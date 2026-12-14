import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import path from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {brandEditor,verifyEditorIcon} from './ned-editor-branding.mjs';
import {editorVersion} from './ned-editor-version.mjs';
const sha=b=>createHash('sha256').update(b).digest('hex');
async function matchesNormalizedTextSha(filePath,expected){
 const text=(await readFile(filePath,'utf8')).replace(/\r\n/g,'\n');
 return expected===sha(Buffer.from(text,'utf8'))||expected===sha(Buffer.from(text.replace(/\n/g,'\r\n'),'utf8'));
}
export async function sourceCliInputs(root){
 const version=JSON.parse(await readFile(path.join(root,'package.json'),'utf8')).version;
 const revision=process.env.NED_BUILD_REVISION||'';
 const artifactVersion=version+(revision?'-'+revision:'');
 const directory=path.join(root,'downloads/cli');
 const metadataName=`cli-build-${artifactVersion}.json`;
 let raw;
 try{raw=await readFile(path.join(directory,metadataName),'utf8');}catch{return undefined;}
 const build=JSON.parse(raw);
 const upstreamLock=JSON.parse(await readFile(path.join(root,'upstream-lock.json'),'utf8'));
 if(build.schemaVersion!==1||build.version!==version||(build.buildRevision??'')!==revision||build.upstreamCommit!==upstreamLock.commit||!Array.isArray(build.files))throw Error('Unreviewed source-built CLI assets metadata');
 if(!await matchesNormalizedTextSha(path.join(root,'distribution/ned/cli-launcher/main.rs'),build.cliLauncherSourceSha256))throw Error('Source-built CLI launcher source hash mismatch');
 if(!await matchesNormalizedTextSha(path.join(root,'scripts/patch-ned-cli-tui.mjs'),build.patchScriptSha256))throw Error('Source-built CLI TUI patch script hash mismatch');
 const cliBinary=`Ned-cli-${artifactVersion}.exe`;
 const engineBinary=`opencode-cli-${artifactVersion}.exe`;
 const files={};
 for(const name of [cliBinary,engineBinary]){
  const item=build.files.find(f=>f.name===name),bytes=await readFile(path.join(directory,name));
  if(!item||bytes.length!==item.bytes||sha(bytes)!==item.sha256)throw Error('Source-built CLI asset hash mismatch: '+name);
  files[name]={...item,bytesData:bytes};
 }
 return {build,files,cliBinary,engineBinary,metadata:metadataName,artifactVersion};
}
export async function sourceEditorInputs(root){
 const identity=await editorVersion(root,{forRelease:true}),directory=path.join(root,'downloads/editor');
 const cliOverride=await sourceCliInputs(root);
 const build=JSON.parse(await readFile(path.join(directory,identity.version==='0.3.8'&&identity.revision==='rebuild1'?'build.json':identity.metadata)));
 const lock=JSON.parse(await readFile(path.join(root,'ned-editor-source-lock.json')));
 const compiledRevision=build.buildRevision??'';
 const compiledVersion=identity.version+(compiledRevision?'-'+compiledRevision:'');
 if(build.schemaVersion!==1||build.version!==identity.version||(build.releaseRevision??compiledRevision)!==identity.revision||(build.compiledArtifactVersion??compiledVersion)!==compiledVersion||build.upstreamCommit!==lock.upstream.commit||!Array.isArray(build.files))throw Error('Unreviewed source-built editor metadata');
 const needEditorCli=!cliOverride&&identity.cliBinary;
 const requiredFiles=[identity.binary,identity.archive,...(needEditorCli?[identity.cliBinary]:[])];
 const files={};for(const name of requiredFiles){
  const item=build.files.find(f=>f.name===name),bytes=await readFile(path.join(directory,name));if(!item||bytes.length!==item.bytes||sha(bytes)!==item.sha256)throw Error('Source-built editor hash mismatch: '+name);files[name]={...item,bytesData:bytes};
 }
 if(needEditorCli){
  if(!await matchesNormalizedTextSha(path.join(root,'distribution/ned/cli-launcher/main.rs'),build.cliLauncherSourceSha256))throw Error('Source-built CLI launcher source hash mismatch');
 }
 const archive=path.join(directory,identity.archive);
 const change=JSON.parse(execFileSync('tar',['-xOf',archive,'./NED_EDITOR_CHANGES.json'],{encoding:'utf8',stdio:['ignore','pipe','pipe']}));
 if(change.version!==identity.version||(change.buildRevision??'')!==compiledRevision||change.iconSha256!==sha(await readFile(path.join(root,'assets/ned-icon.png')))||change.changes.length!==Object.keys(lock.files).length)throw Error('Source-built editor changes mismatch');
 for(const [file,expected]of Object.entries(lock.files)){const item=change.changes.find(c=>c.file===file);if(item?.originalSha256!==expected||sha(execFileSync('tar',['-xOf',archive,'./'+file],{maxBuffer:2*1024*1024,stdio:['ignore','pipe','pipe']}))!==item.sha256)throw Error('Corresponding source file mismatch: '+file);}
 const binary=files[identity.binary].bytesData;
 const about='Ned '+identity.version+(compiledRevision?' · rebuild '+compiledRevision.slice(7):'');
 for(const text of ['About Ned','Quit Ned',about])if(!binary.includes(Buffer.from(text)))throw Error('Built editor missing Ned UI');
 for(const text of ['About Zed','Quit Zed'])if(binary.includes(Buffer.from(text)))throw Error('Built editor retains old menu');
 return {build,files,change,identity,cliOverride};
}
export async function installSourceEditor(root,staged){
 const input=await sourceEditorInputs(root),icon=await readFile(path.join(root,'assets/ned-icon.ico'));
 const branded=brandEditor(input.files[input.identity.binary].bytesData,icon);
 branded.record.component='Ned editor based on Zed 1.31.0';
 branded.record.change='Ned icon resources applied to the source-built Ned menu/About editor; unchanged code sections refer to that compiled input, not to the original vendor executable';
 branded.record.sourceBuild=input.build;branded.record.sourceChanges=input.change;
 await writeFile(path.join(staged,'resources/zed/Zed.exe'),branded.bytes);
 await writeFile(path.join(staged,'resources/ned/editor-branding.json'),JSON.stringify(branded.record,null,2)+'\n');
 if(input.cliOverride){
  const binDir=path.join(staged,'bin');await mkdir(binDir,{recursive:true});
  await writeFile(path.join(binDir,'ned.exe'),input.cliOverride.files[input.cliOverride.cliBinary].bytesData);
  await writeFile(path.join(staged,'resources/opencode-cli.exe'),input.cliOverride.files[input.cliOverride.engineBinary].bytesData);
 }else if(input.identity.cliBinary){
  const binDir=path.join(staged,'bin');await mkdir(binDir,{recursive:true});
  await writeFile(path.join(binDir,'ned.exe'),input.files[input.identity.cliBinary].bytesData);
 }
 const sources=path.join(staged,'resources/ned/sources');await mkdir(sources,{recursive:true});
 await rm(path.join(sources,'zed-source-v1.28.1.tar.gz'),{force:true});
 const archive=path.join(root,'downloads/editor',input.identity.archive);
 const licenses=path.join(staged,'resources/ned/licenses');await mkdir(licenses,{recursive:true});
 for(const [member,target]of [['./LICENSE-GPL','Zed-GPL.txt'],['./LICENSE-APACHE','Zed-Apache.txt'],['./Cargo.lock','Zed-Cargo.lock']]){
  await writeFile(path.join(licenses,target),execFileSync('tar',['-xOf',archive,member],{maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']}));
 }
 const runtimeLock=JSON.parse(await readFile(path.join(root,'ned-runtime-lock.json'),'utf8'));
 const linuxItem=runtimeLock.artifacts.find(a=>a.file==='zed-linux-x86_64.tar.gz');
 const linuxArchive=path.join(root,'.cache/ned/archives',linuxItem.file);
 if(sha(await readFile(linuxArchive))!==linuxItem.sha256)throw Error('Zed Linux archive hash mismatch for third-party notices');
 await writeFile(path.join(licenses,'Zed-third-party.md'),execFileSync('tar',['-xOf',linuxArchive,'zed.app/licenses.md'],{maxBuffer:16*1024*1024,stdio:['ignore','pipe','pipe']}));
 await writeFile(path.join(sources,'NED_EDITOR_CHANGES.json'),JSON.stringify(input.change,null,2)+'\n');
 await writeFile(path.join(sources,'NED_EDITOR_SOURCE.txt'),'Modified corresponding source: source/'+input.identity.archive+' in the accompanying offline TGZ.\nKeep that source archive with the distribution. Exact archive hash is recorded in ../editor-branding.json sourceBuild.files.\n');
 return branded.record;
}
export async function verifySourceEditor(root,resources){
 const input=await sourceEditorInputs(root),record=JSON.parse(await readFile(path.join(resources,'ned/editor-branding.json'))),bytes=await readFile(path.join(resources,'zed/Zed.exe'));
 if(record.sourceBuild?.sourceCommit!==input.build.sourceCommit||record.originalSha256!==input.files[input.identity.binary].sha256||record.modifiedSha256!==sha(bytes)||JSON.stringify(record.sourceChanges)!==JSON.stringify(input.change))throw Error('Installed source-built editor provenance mismatch');
 if(JSON.stringify(JSON.parse(await readFile(path.join(resources,'ned/sources/NED_EDITOR_CHANGES.json'))))!==JSON.stringify(input.change))throw Error('Installed editor source changes mismatch');
 if(input.cliOverride){
  const cliBytes=await readFile(path.join(resources,'..','bin','ned.exe'));
  if(sha(cliBytes)!==input.cliOverride.files[input.cliOverride.cliBinary].sha256)throw Error('Installed source-built CLI launcher hash mismatch');
  const engineBytes=await readFile(path.join(resources,'opencode-cli.exe'));
  if(sha(engineBytes)!==input.cliOverride.files[input.cliOverride.engineBinary].sha256)throw Error('Installed Ned-branded opencode-cli.exe hash mismatch');
 }else if(input.identity.cliBinary){
  const cliBytes=await readFile(path.join(resources,'..','bin','ned.exe'));
  if(sha(cliBytes)!==input.files[input.identity.cliBinary].sha256)throw Error('Installed source-built CLI launcher hash mismatch');
 }
 verifyEditorIcon(bytes,await readFile(path.join(root,'assets/ned-icon.ico')));
 return {sourceCommit:input.build.sourceCommit,upstreamCommit:input.build.upstreamCommit,menuAndAboutFromSource:true,...((input.cliOverride||input.identity.cliBinary)?{cliLauncherFromSource:true}:{}),...(input.cliOverride?{cliEngineBrandedFromSource:true,cliAssetsCommit:input.cliOverride.build.sourceCommit}:{}),correspondingSourceLocation:'offline TGZ source/'+input.identity.archive,windowsGuiAcceptance:false};
}
export async function installSourceCliAssets(root,staged){
 const cli=await sourceCliInputs(root);
 if(!cli)throw Error('Source-built CLI assets are required for harness-only Ned releases');
 const binDir=path.join(staged,'bin');await mkdir(binDir,{recursive:true});
 await writeFile(path.join(binDir,'ned.exe'),cli.files[cli.cliBinary].bytesData);
 await writeFile(path.join(staged,'resources/opencode-cli.exe'),cli.files[cli.engineBinary].bytesData);
 return cli;
}
export async function verifySourceCliAssets(root,resources){
 const cli=await sourceCliInputs(root);
 if(!cli)throw Error('Source-built CLI assets metadata missing for harness-only verification');
 const cliBytes=await readFile(path.join(resources,'..','bin','ned.exe'));
 if(sha(cliBytes)!==cli.files[cli.cliBinary].sha256)throw Error('Installed source-built CLI launcher hash mismatch');
 const engineBytes=await readFile(path.join(resources,'opencode-cli.exe'));
 if(sha(engineBytes)!==cli.files[cli.engineBinary].sha256)throw Error('Installed Ned-branded opencode-cli.exe hash mismatch');
 return {sourceCommit:cli.build.sourceCommit,upstreamCommit:cli.build.upstreamCommit,cliLauncherFromSource:true,cliEngineBrandedFromSource:true,cliAssetsCommit:cli.build.sourceCommit,windowsGuiAcceptance:false};
}
