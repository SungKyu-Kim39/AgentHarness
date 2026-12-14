// Reuse audited fixed runtimes, rebuild all Ned-authored executable JS from current source.
import { readFile,writeFile,mkdir,rm,cp,access,readdir,stat } from 'node:fs/promises';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createPackage } from '@electron/asar';
import { fileHash,verifyManifest } from './installer-audit.mjs';
import { verifyBundledHost, verifyBundledCli } from './ned-host-smoke.mjs';
import { updateReleaseLauncher, updateReleaseMcpNodeWorker, updateReleaseSupervisor } from './release-supervisor.mjs';
import { isCliVersion, isHarnessOnlyVersion, isReleaseVersion, isGhidraVersion, isModernVersion, isWorkspaceToolsVersion } from './release-policy.mjs';

const json=async file=>JSON.parse(await readFile(file,'utf8'));
const exists=file=>access(file).then(()=>true,()=>false);
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
async function ghidraInputs(root){return Object.fromEntries(await Promise.all(['ghidra-runtime-lock.json','scripts/bundle-ghidra.py','scripts/CompileGhidraGuard.java','distribution/NedOfflineNetworkGuard.java'].map(async file=>[file,await fileHash(path.join(root,file))])));}
async function workspaceToolsInputs(root){return Object.fromEntries(await Promise.all(['workspace-tools-lock.json','workspace-tools-node-lock.json','scripts/bundle-workspace-tools.py'].map(async file=>[file,await fileHash(path.join(root,file))])));}
async function runtimeUpgradeInputs(root){return Object.fromEntries(await Promise.all(['electron-runtime-lock.json','agent-desktop-lock.json','openviking-upgrade-lock.json'].map(async file=>[file,await fileHash(path.join(root,file))])));}

async function overlayElectron(root,cache,staged,seven){
 const lock=await json(path.join(root,'electron-runtime-lock.json'));
 const archive=path.join(cache,'electron',lock.artifact.file);
 if((await stat(archive)).size!==lock.artifact.bytes||await fileHash(archive)!==lock.artifact.sha256)throw Error('Pinned Electron archive hash mismatch; run python3 scripts/release-inputs.py');
 const stage=path.join(cache,'electron-stage');
 await rm(stage,{recursive:true,force:true});await mkdir(stage,{recursive:true});
 try{
  execFileSync(seven,['x','-y','-o'+stage,archive],{stdio:'ignore'});
  for(const entry of await readdir(staged))if(entry!=='resources')await rm(path.join(staged,entry),{recursive:true,force:true});
  for(const entry of await readdir(stage)){
   if(entry==='resources'||entry==='version')continue;
   const target=entry==='electron.exe'?'Ned.exe':entry==='LICENSE'?'LICENSE.electron.txt':entry;
   await cp(path.join(stage,entry),path.join(staged,target),{recursive:true});
  }
 }finally{await rm(stage,{recursive:true,force:true});}
}

async function overlayAgentDesktop(root,staged){
 const lock=await json(path.join(root,'agent-desktop-lock.json'));
 const winArtifact=lock.artifacts.find(a=>a.platform==='windows-x64');
 const srcArtifact=lock.artifacts.find(a=>!a.platform);
 const winArchive=path.join(root,'.cache/agent-desktop',winArtifact.file);
 const srcArchive=path.join(root,'.cache/agent-desktop',srcArtifact.file);
 if(await fileHash(winArchive)!==winArtifact.sha256||await fileHash(srcArchive)!==srcArtifact.sha256)throw Error('Pinned agent-desktop archive hash mismatch; run python3 scripts/release-inputs.py');
 const target=path.join(staged,'resources/runtime/windows-x64/agent-desktop');
 const dll=await readFile(path.join(target,'vcruntime140.dll'));
 if(sha(dll)!==lock.windowsRuntime.sha256)throw Error('Pinned Microsoft runtime dependency changed');
 const cpythonLicense=await readFile(path.join(target,'LICENSE.CPython-Windows.txt'));
 const names=execFileSync('tar',['-tzf',winArchive],{encoding:'utf8'}).trim().split('\n');
 if(names.some(n=>n.startsWith('/')||n.split('/').includes('..')||/[^\x20-\x7e]/.test(n)))throw Error('Unsafe agent-desktop archive paths');
 await rm(target,{recursive:true,force:true});await mkdir(target,{recursive:true});
 execFileSync('tar',['-xzf',winArchive,'-C',target]);
 const licenseBytes=execFileSync('tar',['-xOf',srcArchive,`agent-desktop-${lock.commit}/LICENSE`],{maxBuffer:2*1024*1024});
 await writeFile(path.join(target,'LICENSE.txt'),licenseBytes);
 await cp(srcArchive,path.join(target,'source.tar.gz'));
 await writeFile(path.join(target,'vcruntime140.dll'),dll);
 await writeFile(path.join(target,'LICENSE.CPython-Windows.txt'),cpythonLicense);
 const files=[];
 for(const name of (await readdir(target)).filter(n=>n!=='manifest.json').sort()){files.push({path:name,sha256:await fileHash(path.join(target,name))});}
 const manifestPath=path.join(target,'manifest.json');
 await writeFile(manifestPath,JSON.stringify({schemaVersion:1,version:lock.version,commit:lock.commit,files},null,2)+'\n');
 if(await fileHash(manifestPath)!==lock.manifests['windows-x64'])throw Error('Staged agent-desktop manifest differs from agent-desktop-lock.json');
}

async function overlayOpenCodeCli(root,cache,staged){
 const lock=await json(path.join(root,'desktop-runtime-lock.json'));
 const pkg=lock.packages.find(p=>p.name==='@opencode/cli-windows-x64-baseline');
 if(!pkg)throw Error('Missing Windows OpenCode CLI pin in desktop-runtime-lock.json');
 const archive=path.join(cache,'opencode',`cli-windows-x64-baseline-${pkg.version}.tgz`);
 if(await fileHash(archive)!==pkg.sha256)throw Error('Pinned OpenCode CLI archive mismatch; run python3 scripts/release-inputs.py');
 const stage=path.join(cache,'opencode-cli-stage');
 await rm(stage,{recursive:true,force:true});await mkdir(stage,{recursive:true});
 try{
  execFileSync('tar',['-xzf',archive,'-C',stage,'package/bin/opencode.exe']);
  await cp(path.join(stage,'package/bin/opencode.exe'),path.join(staged,'resources/opencode-cli.exe'));
 }finally{await rm(stage,{recursive:true,force:true});}
}

export async function prepareRelease(root,cache,staged,version,seven,record=false) {
 if(!isReleaseVersion(version))throw Error('Review a new runtime baseline before the next release');
 const {url: _download, components, ...base}=await json(path.join(root,'scripts/ned-bootstrap-lock.json'));
 const lockFile=path.join(root,'release-runtime-lock.json');
 if(!record){
  const lock=await json(lockFile),proof=await json(path.join(staged,'resources/ned/runtime-optimization.json'));
  if(lock.version!==version||lock.baseline.sha256!==base.sha256||lock.optimizerSha256!==await fileHash(path.join(root,'scripts/optimize-runtime.py'))||lock.reportSha256!==await fileHash(path.join(staged,'resources/ned/runtime-optimization.json')))throw Error('Stale prepared runtime; run release-prepare and review its lock first');
  if(isGhidraVersion(version)&&lock.supervisorSha256!==await fileHash(path.join(root,'scripts/sidecar-supervisor.py')))throw Error('Stale process supervisor; rebuild and review its runtime manifest');
  if(isGhidraVersion(version)&&lock.launcherSha256&&lock.launcherSha256!==await fileHash(path.join(root,'scripts/openviking-launch.py')))throw Error('Stale OpenViking launcher; rebuild and review its runtime manifest');
  if(isGhidraVersion(version)&&lock.mcpNodeWorkerSha256&&lock.mcpNodeWorkerSha256!==await fileHash(path.join(root,'scripts/mcp-node-worker.cjs')))throw Error('Stale MCP node worker; rebuild and review its runtime manifest');
  if(isGhidraVersion(version)&&JSON.stringify(lock.ghidraInputs)!==JSON.stringify(await ghidraInputs(root)))throw Error('Stale Ghidra inputs; rebuild and review its runtime manifest');
  if(isWorkspaceToolsVersion(version)&&JSON.stringify(lock.workspaceToolsInputs)!==JSON.stringify(await workspaceToolsInputs(root)))throw Error('Stale workspace tools inputs; rebuild and review its runtime manifest');
  if(lock.runtimeUpgradeInputs&&JSON.stringify(lock.runtimeUpgradeInputs)!==JSON.stringify(await runtimeUpgradeInputs(root)))throw Error('Stale runtime upgrade inputs; rebuild and review its runtime manifest');
  for(const [name,item]of Object.entries(lock.components))await verifyManifest(path.join(staged,'resources/runtime/windows-x64',name),item.manifestSha256,name==='mcp');
  return {lock,proof};
 }
 const installer=path.join(cache,'bootstrap','installer.exe');
 if(await fileHash(installer)!==base.sha256)throw Error('Baseline installer hash mismatch; run python3 scripts/release-inputs.py');
 await rm(staged,{recursive:true,force:true});await mkdir(staged,{recursive:true});
 execFileSync(seven,['x','-y','-o'+staged,installer],{stdio:'ignore'});
 await rm(path.join(staged,'$PLUGINSDIR'),{recursive:true,force:true});await rm(path.join(staged,'Uninstall Ned.exe'),{force:true});
 if(isHarnessOnlyVersion(version)){
  await rm(path.join(staged,'resources/zed'),{recursive:true,force:true});
  await rm(path.join(staged,'resources/ned/editor-branding.json'),{force:true});
  await rm(path.join(staged,'resources/ned/locks/zed.json'),{force:true});
  await rm(path.join(staged,'resources/ned/sources'),{recursive:true,force:true});
  for(const lic of ['Zed-GPL.txt','Zed-Apache.txt','Zed-Cargo.lock','Zed-third-party.md'])await rm(path.join(staged,'resources/ned/licenses',lic),{force:true});
 }
 for(const name of ['openviking','mcp','rea','agent-desktop'])await verifyManifest(path.join(staged,'resources/runtime/windows-x64',name),components[name],name==='mcp');
 await overlayElectron(root,cache,staged,seven);
 await overlayAgentDesktop(root,staged);
 execFileSync('python3',[path.join(root,'scripts/upgrade-openviking.py'),'apply',path.join(staged,'resources/runtime/windows-x64/openviking'),'--record'],{cwd:root,stdio:'inherit'});
 const sources=path.join(cache,'handover-sources');await rm(sources,{recursive:true,force:true});await mkdir(sources,{recursive:true});
 const report=execFileSync('python3',[path.join(root,'scripts/optimize-runtime.py'),path.join(staged,'resources'),sources],{cwd:root,encoding:'utf8',maxBuffer:4*1024*1024});
 const proof=JSON.parse(report);
 if(isGhidraVersion(version)){
  execFileSync('python3',[path.join(root,'scripts/bundle-ghidra.py'),path.join(staged,'resources/runtime/windows-x64/ghidra')],{cwd:root,stdio:'inherit'});
  const ghidraManifest=path.join(staged,'resources/runtime/windows-x64/ghidra/manifest.json');
  proof.components.ghidra={originalManifestSha256:await fileHash(ghidraManifest),manifestSha256:await fileHash(ghidraManifest),files:(await json(ghidraManifest)).files.length};
 }
 if(isWorkspaceToolsVersion(version)){
  execFileSync('python3',[path.join(root,'scripts/bundle-workspace-tools.py'),path.join(staged,'resources/runtime/windows-x64/workspace-tools')],{cwd:root,stdio:'inherit'});
  const wtManifest=path.join(staged,'resources/runtime/windows-x64/workspace-tools/manifest.json');
  proof.components['workspace-tools']={originalManifestSha256:await fileHash(wtManifest),manifestSha256:await fileHash(wtManifest),files:(await json(wtManifest)).files.length};
 }
 const supervisorSha256=isGhidraVersion(version)?await updateReleaseSupervisor(root,staged,proof):undefined;
 const launcherSha256=isGhidraVersion(version)?await updateReleaseLauncher(root,staged,proof):undefined;
 const mcpNodeWorkerSha256=isGhidraVersion(version)?await updateReleaseMcpNodeWorker(root,staged,proof):undefined;
 const lock={schemaVersion:1,version,supervisorSha256,launcherSha256,mcpNodeWorkerSha256,baseline:base,optimizerSha256:await fileHash(path.join(root,'scripts/optimize-runtime.py')),reportSha256:await fileHash(path.join(staged,'resources/ned/runtime-optimization.json')),components:proof.components,ghidraInputs:await ghidraInputs(root),...(isWorkspaceToolsVersion(version)?{workspaceToolsInputs:await workspaceToolsInputs(root)}:{}),runtimeUpgradeInputs:await runtimeUpgradeInputs(root)};
 await writeFile(lockFile,JSON.stringify(lock,null,2)+'\n');
 console.log(`Runtime prepared: ${proof.payloadFilesAvoided} file writes and ${proof.installedBytesAvoided} installed bytes avoided.`);
 return {lock,proof};
}

export async function refreshReleaseHost(root,cache,staged,version,sourceCommit) {
 const harnessOnly=isHarnessOnlyVersion(version);
 const changes=execFileSync('git',['diff','HEAD','--name-only','--','src','distribution','scripts','package.json','package-lock.json','skills-lock.json','reviewed-skills-lock.json','release-runtime-lock.json','python-runtime-lock.json','openviking-upgrade-lock.json','ghidra-runtime-lock.json','workspace-tools-lock.json','workspace-tools-node-lock.json','electron-runtime-lock.json','desktop-runtime-lock.json','agent-desktop-lock.json','upstream-lock.json','ned-acp-lock.json','ned-runtime-lock.json','ned-editor-source-lock.json','egm-lock.json','studio-assets-lock.json','vendor/skills'],{cwd:root,encoding:'utf8'}).trim();
 if(changes)throw Error('Commit reviewed executable and bundle inputs before release build: '+changes);
 execFileSync(process.execPath,[path.join(root,'scripts/prepare-acp.mjs')],{cwd:root,stdio:'inherit'});
 execFileSync(process.execPath,[path.join(root,'scripts/ned-build.mjs')],{cwd:root,stdio:'inherit'});
 await overlayOpenCodeCli(root,cache,staged);
 const app=path.join(cache,'release-asar');await rm(app,{recursive:true,force:true});await mkdir(app,{recursive:true});
 for(const name of ['main.cjs','studio-preload.cjs','user-mcp-preload.cjs','hud-preload.cjs','package.json'])await cp(path.join(cache,'app',name),path.join(app,name));
 const smoke=verifyBundledHost(await readFile(path.join(app,'main.cjs')));
 // Fully bundled host needs only Electron/builtins: do not copy unused React/CLI development dependencies into ASAR.
 await createPackage(app,path.join(staged,'resources/app.asar'));
 const resources=path.join(staged,'resources/ned');
 await cp(path.join(cache,'app/agent.cjs'),path.join(resources,'agent.cjs'));
 let cliSmoke;
 if(isCliVersion(version)){
  await cp(path.join(cache,'app/cli.cjs'),path.join(resources,'cli.cjs'));
  cliSmoke=verifyBundledCli(await readFile(path.join(resources,'cli.cjs')));
 }
 if(harnessOnly){
  await rm(path.join(staged,'resources/zed'),{recursive:true,force:true});
  await rm(path.join(resources,'editor-branding.json'),{force:true});
  await rm(path.join(resources,'locks/zed.json'),{force:true});
  await rm(path.join(resources,'sources'),{recursive:true,force:true});
  for(const lic of ['Zed-GPL.txt','Zed-Apache.txt','Zed-Cargo.lock','Zed-third-party.md'])await rm(path.join(resources,'licenses',lic),{force:true});
 }
 await cp(path.join(cache,'app/ACP-THIRD-PARTY-NOTICES.txt'),path.join(resources,'licenses/ACP-THIRD-PARTY-NOTICES.txt'));
 await cp(path.join(root,'.cache/opencode/source/LICENSE'),path.join(resources,'licenses/OpenCode-MIT.txt'));
 await rm(path.join(resources,'skills'),{recursive:true,force:true});await cp(path.join(root,'vendor/skills'),path.join(resources,'skills'),{recursive:true});
 await rm(path.join(resources,'skill-seed'),{recursive:true,force:true});
 await rm(path.join(resources,'personal-pack-recovery.py'),{force:true});
 for(const [from,to]of [['scripts/sidecar-supervisor.py','python-supervisor.py'],['distribution/python-runner.py','python-runner.py'],['distribution/python-inspector.py','python-inspector.py'],['distribution/ast-audit-worker.py','ast-audit-worker.py'],['docs/python-conda.md','python-conda.md'],['distribution/rea-ghidra-worker.mjs','rea-ghidra-worker.mjs'],['skills-lock.json','skills-lock.json'],['agent-config.example.json','agent-config.example.json'],['docs/offline-setup.md','GETTING_STARTED.md'],['docs/bundled-skills.md','SKILLS_GUIDE.md'],['docs/license-policy.md','LICENSE_POLICY.md'],['THIRD_PARTY_NOTICES.md','licenses/THIRD_PARTY_NOTICES.md'],['docs/git-and-binary-analysis.md','git-and-binary-analysis.md'],['docs/extension-guide.md','extension-guide.md'],['docs/openviking-studio.md','openviking-studio.md'],['docs/compaction-troubleshooting.md','compaction-troubleshooting.md'],['docs/openviking-personal-migration.md','openviking-personal-migration.md']])await cp(path.join(root,from),path.join(resources,to));
 const astryxFile=path.join(root,'astryx-offline-lock.json');
 if(await exists(astryxFile)){
  const astryx=await json(astryxFile),archive=path.join(root,'downloads/astryx',astryx.archive.name);
  if(await fileHash(archive)!==astryx.archive.sha256)throw Error('Astryx offline kit hash mismatch');
  for(const input of astryx.starterInputs)if(await fileHash(path.join(root,input.path))!==input.sha256)throw Error('Stale Astryx kit input');
  await mkdir(path.join(resources,'astryx'),{recursive:true});
  await cp(archive,path.join(resources,'astryx',astryx.archive.name));
  await cp(astryxFile,path.join(resources,'astryx/astryx-offline-lock.json'));
  for(const file of ['astryx.md',...(harnessOnly?[]:['zed-native-agent.md']),'subagents.md',...(isModernVersion(version)?['egm.md',...(harnessOnly?[]:['zed-history-import.md']),'changes-'+version+'.md','validation-'+version+'.md']:[])])await cp(path.join(root,'docs',file),path.join(resources,file));
 }
 if(isModernVersion(version))for(const file of await readdir(path.join(root,'docs')))if(file.endsWith('.md'))await cp(path.join(root,'docs',file),path.join(resources,file));
 if(isModernVersion(version))await cp(path.join(root,'node_modules/yaml/LICENSE'),path.join(resources,'licenses/yaml-ISC.txt'));
 if(isModernVersion(version))for(const file of ['egm-lock.json','studio-assets-lock.json',...(isWorkspaceToolsVersion(version)?['workspace-tools-lock.json','workspace-tools-node-lock.json']:[])])await cp(path.join(root,file),path.join(resources,'locks',file));
 for(const [from,to]of [['agent-desktop-lock.json','agent-desktop.json'],...(harnessOnly?[]:[['ned-runtime-lock.json','zed.json']]),['ned-acp-lock.json','acp.json'],['electron-runtime-lock.json','electron.json'],['desktop-runtime-lock.json','opencode.json']])await cp(path.join(root,from),path.join(resources,'locks',to));
 await cp(path.join(root,'release-runtime-lock.json'),path.join(resources,'locks/release-runtime.json'));
 const info={schemaVersion:1,product:'Ned',version,buildRevision:process.env.NED_BUILD_REVISION||undefined,sourceCommit,baselineRuntime:(await json(path.join(root,'release-runtime-lock.json'))).baseline,hostBuiltFromSource:true,acpBuiltFromPinnedSource:true,...(harnessOnly?{harnessOnly:true}:{}),upstreamAcpSourceLockSha256:await fileHash(path.join(root,'ned-acp-lock.json')),buildDependencyLockSha256:await fileHash(path.join(root,'scripts/acp-build/package-lock.json')),hostModuleSmoke:smoke,...(cliSmoke?{cliModuleSmoke:cliSmoke}:{}),windowsAcceptance:false};
 await writeFile(path.join(resources,'build-info.json'),JSON.stringify(info,null,2)+'\n');
 return info;
}
