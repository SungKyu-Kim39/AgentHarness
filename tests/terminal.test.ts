import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile,readFile,rm}from'node:fs/promises';
import {tmpdir}from'node:os';import path from'node:path';import{parse}from'jsonc-parser';
import{terminalShell,zedTerminalShell,supportedTerminal,setDefaultTerminal,ensureTerminalTasks}from'../distribution/ned/terminal';
import{prepareEditor}from'../distribution/ned/profile';
test('CMD selection survives an update; legacy flat shell migrates to with_arguments; both independent terminals preserve JSONC and use the selected project',async t=>{
 const root=await mkdtemp(path.join(tmpdir(),'ned-terminal-'));t.after(()=>rm(root,{recursive:true,force:true}));const editor=path.join(root,'editor');await mkdir(path.join(editor,'config'),{recursive:true});
 const file=path.join(editor,'config/settings.json');await writeFile(file,'// USER_NOTE\n{"terminal":{"font_size":19}}');
 await setDefaultTerminal(editor,'cmd');await prepareEditor(root,'/Ned','/resources','/descriptor','http://127.0.0.1:9');
 const value=parse(await readFile(file,'utf8'));assert.deepEqual(value.terminal.shell,zedTerminalShell('cmd'));assert.equal(value.terminal.font_size,19);assert.match(await readFile(file,'utf8'),/USER_NOTE/);
 // Legacy <=0.4.5 flat { program, args } shell must migrate to externally-tagged { with_arguments: { program, args } } while preserving CMD choice.
 await writeFile(file,`// LEGACY_NOTE\n${JSON.stringify({terminal:{font_size:19,shell:terminalShell('cmd')}},null,2)}\n`);
 await prepareEditor(root,'/Ned','/resources','/descriptor','http://127.0.0.1:9');
 const migrated=parse(await readFile(file,'utf8'));assert.deepEqual(migrated.terminal.shell,zedTerminalShell('cmd'));assert.equal(migrated.terminal.font_size,19);assert.match(await readFile(file,'utf8'),/LEGACY_NOTE/);
 assert.ok(supportedTerminal({args:['/D'],program:terminalShell('cmd').program}));assert.ok(supportedTerminal(zedTerminalShell('cmd')));assert.ok(!supportedTerminal({program:'cmd.exe',args:['/C','untrusted']}));
 const tasksFile=path.join(editor,'config/tasks.json');await writeFile(tasksFile,'// MY_TASK\n[{"label":"custom","command":"my-build"},]');
 await ensureTerminalTasks(editor,'win32');await ensureTerminalTasks(editor,'win32');const tasks=parse(await readFile(tasksFile,'utf8'));assert.equal(tasks.length,3);assert.equal(tasks[0].command,'my-build');
 for(const task of tasks.slice(1)){assert.equal(task.cwd,'$ZED_WORKTREE_ROOT');assert.equal(task.use_new_terminal,true);}
 assert.match(await readFile(tasksFile,'utf8'),/MY_TASK/);
});

test('shell inheritance excludes host secrets and high-risk shell guard allows normal dev commands while flagging catastrophic ones', async t => {
 const { terminalEnvironment } = await import('../distribution/terminal-jobs');
 const { isHighRiskShellCommand } = await import('../distribution/host-tools');
 const { ProjectFiles } = await import('../src/main/files');
 const env = terminalEnvironment({ PATH:'current-path', TEAM_SDK:'sdk', APIKey:'private', ned_internal:'private', NED_TERMINAL_ENV_EXCLUDE:'CUSTOM', custom:'private' });
 assert.equal(env.Path,'current-path');
 assert.equal(env.TEAM_SDK,'sdk');
 assert.deepEqual(Object.keys(env).sort(),['Path','TEAM_SDK']);
 const root = await mkdtemp(path.join(tmpdir(),'ned-shell-guard-')); t.after(() => rm(root,{recursive:true,force:true}));
 await writeFile(path.join(root,'safe.txt'),'text');
 await mkdir(path.join(root,'build'));
 const files = new ProjectFiles(root);
 for (const [shell, command] of [
  ['powershell','Get-Content safe.txt'],
  ['cmd','dir /b /s'],
  ['powershell','npm run build && npm test'],
  ['powershell','node --import tsx --test tests/terminal.test.ts'],
  ['powershell','python -m pytest -q tests/'],
  ['powershell','git status --short'],
  ['powershell','git diff HEAD~1 | Select-Object -First 40'],
  ['powershell','Get-ChildItem | Format-Table Name, Length'],
  ['powershell','& "C:\\Program Files (x86)\\Microsoft Visual Studio\\2019\\BuildTools\\MSBuild\\Current\\Bin\\MSBuild.exe" App.sln /p:Configuration=Release'],
  ['powershell','Remove-Item -Recurse -Force build'],
  ['powershell','Remove-Item -Recurse -Force dist\\*'],
  ['powershell','Remove-Item -Recurse -Force C:\\work\\myproj\\build'],
  ['powershell','Remove-Item -Recurse -Force $buildDir'],
  ['powershell','Remove-Item -Recurse -Force $env:TEMP\\ned-cache'],
  ['cmd','rd /s /q build'],
  ['cmd','cmd /c dir /b'],
  ['cmd','cmd /c "echo %PATH% && npm test"'],
  ['powershell','powershell -Command "Get-Date"'],
  ['powershell','powershell -File scripts\\build.ps1'],
  ['powershell','conda shell.powershell hook | Out-String | Invoke-Expression'],
  ['powershell','Invoke-RestMethod http://127.0.0.1:8000/health'],
  ['powershell','Invoke-WebRequest http://localhost:3000/api'],
  ['cmd','curl.exe -s http://127.0.0.1:8080/status'],
  ['cmd','reg query HKLM\\SOFTWARE\\Microsoft\\VisualStudio'],
  ['cmd','sc query Spooler'],
  ['cmd','netsh interface show interface'],
  ['cmd','icacls safe.txt'],
  ['cmd','schtasks /query'],
  ['powershell','Set-ExecutionPolicy -Scope Process Bypass'],
  ['powershell','rg "DownloadFile(" src/'],
  ['powershell','Start-Process notepad.exe safe.txt'],
 ] as const) {
  assert.equal(await isHighRiskShellCommand(files, shell, command), false, `expected normal command: ${command}`);
 }
 for (const [shell, command] of [
  ['cmd','format D: /q'],
  ['cmd','diskpart'],
  ['cmd','bcdedit /set default safeboot'],
  ['powershell','Format-Volume -DriveLetter D'],
  ['cmd','reg add HKLM\\Software\\Test /v Key /d Value'],
  ['cmd','reg delete HKLM\\Software\\Test /f'],
  ['cmd','sc stop Spooler'],
  ['cmd','sc delete CustomService'],
  ['cmd','netsh advfirewall set allprofiles state off'],
  ['cmd','icacls C:\\temp /grant Everyone:F'],
  ['cmd','takeown /f C:\\temp\\file.txt'],
  ['powershell','Set-ItemProperty HKLM:\\Software\\Test -Name A -Value 1'],
  ['powershell','Set-ExecutionPolicy Unrestricted -Scope LocalMachine'],
  ['cmd','del C:\\Windows\\System32\\target.dll'],
  ['powershell','Set-Content "C:\\Program Files\\App\\config.ini" "hack"'],
  ['cmd','echo hi > C:\\Windows\\win.ini'],
  ['powershell','Remove-Item -Recurse -Force C:\\'],
  ['powershell','Remove-Item -Recurse -Force C:\\Windows\\Temp'],
  ['powershell','Remove-Item -Rec -Fo C:\\Users'],
  ['powershell','Remove-Item -Recurse -Force C:\\Users\\alice'],
  ['powershell','Remove-Item -Recurse -Force $env:USERPROFILE'],
  ['powershell','Remove-Item -Recurse -Force %APPDATA%'],
  ['powershell','Remove-Item -Recurse -Force .'],
  ['powershell','Remove-Item -Recurse -Force *'],
  ['powershell','rm -rf /'],
  ['cmd','rd /s /q C:\\Windows'],
  ['cmd','rd /s /q C:\\Users'],
  ['cmd','cmd /c rd /s /q C:\\Users'],
  ['powershell','cmd /c "rd /s /q C:\\Users"'],
  ['powershell','powershell -Command "Restart-Computer -Force"'],
  ['powershell','powershell -enc aXdy'],
  ['powershell','Start-Process cmd -ArgumentList "/c format D:"'],
  ['powershell','Start-Process powershell -Verb RunAs'],
  ['powershell','iex "Remove-Item -Recurse -Force C:\\Windows"'],
  ['cmd','shutdown /s /t 0'],
  ['cmd','net user admin Password123'],
  ['powershell','git push --force'],
  ['powershell','git push -f origin main'],
  ['powershell','echo ok && git push --force-with-lease'],
 ] as const) {
  assert.equal(await isHighRiskShellCommand(files, shell, command), true, `expected high-risk command: ${command}`);
 }
});

test('terminalEnvironment isolates host ORCA_* vars and overlays only the calling session Orca identity and CLI PATH', async () => {
 const { terminalEnvironment } = await import('../distribution/terminal-jobs');
 const { extractOrcaSessionContext } = await import('../distribution/ned/cli-policy');
 // Host process.env has stale ORCA_* from another tab; Zed/other session must never inherit it.
 const hostEnv = {
  PATH: '/usr/bin',
  ORCA_TERMINAL_HANDLE: 'stale-host-pane',
  ORCA_AGENT_LAUNCH_TOKEN: 'stale-host-token',
  API_TOKEN: 'secret-token',
 };
 const zedEnv = terminalEnvironment(hostEnv);
 assert.equal(zedEnv.ORCA_TERMINAL_HANDLE, undefined);
 assert.equal(zedEnv.ORCA_AGENT_LAUNCH_TOKEN, undefined);
 assert.equal(zedEnv.API_TOKEN, undefined);

 // Orca CLI session extracts only safe ORCA_* vars (never ORCA_OPENCODE_*) and Orca CLI PATH.
 const orcaDir = process.platform === 'win32' ? 'C:\\Users\\dev\\AppData\\Local\\Orca\\cli' : '/opt/orca/bin';
 const orcaBin = process.platform === 'win32' ? orcaDir + '\\orca.exe' : orcaDir + '/orca';
 const ctx = extractOrcaSessionContext({
  PATH: orcaDir + path.delimiter + '/usr/bin',
  ORCA_TERMINAL_HANDLE: 'term-tab-2',
  ORCA_AGENT_SESSION_ID: 'sess-tab-2',
  ORCA_AGENT_LAUNCH_TOKEN: 'launch-tok-2',
  ORCA_BOT_TOOLS_TOKEN: 'bot-tok-2',
  ORCA_CLI_COMMAND: orcaBin,
  ORCA_OPENCODE_CONFIG_DIR: '/should/be/blocked',
  SECRET_TOKEN: 'must-not-extract',
 });
 assert.equal(ctx.orcaContext, true);
 assert.equal(ctx.orcaEnv?.ORCA_TERMINAL_HANDLE, 'term-tab-2');
 assert.equal(ctx.orcaEnv?.ORCA_AGENT_SESSION_ID, 'sess-tab-2');
 assert.equal(ctx.orcaEnv?.ORCA_AGENT_LAUNCH_TOKEN, 'launch-tok-2');
 assert.equal(ctx.orcaEnv?.ORCA_BOT_TOOLS_TOKEN, 'bot-tok-2');
 assert.equal(ctx.orcaEnv?.ORCA_OPENCODE_CONFIG_DIR, undefined);
 assert.equal((ctx.orcaEnv as any)?.SECRET_TOKEN, undefined);
 assert.deepEqual(ctx.orcaPathEntries, [orcaDir]);

 const sessionEnv = terminalEnvironment(hostEnv, { orcaEnv: ctx.orcaEnv, orcaPathEntries: ctx.orcaPathEntries });
 assert.equal(sessionEnv.ORCA_TERMINAL_HANDLE, 'term-tab-2');
 assert.equal(sessionEnv.ORCA_AGENT_SESSION_ID, 'sess-tab-2');
 assert.equal(sessionEnv.ORCA_AGENT_LAUNCH_TOKEN, 'launch-tok-2');
 assert.equal(sessionEnv.ORCA_BOT_TOOLS_TOKEN, 'bot-tok-2');
 assert.equal(sessionEnv.ORCA_OPENCODE_CONFIG_DIR, undefined);
 assert.equal(sessionEnv.API_TOKEN, undefined);
 assert.ok(String(sessionEnv.Path).startsWith(orcaDir + path.delimiter));
});

test('terminal_status and stop_terminal accept omitted id and return actionable guidance on invalid UUID', async t => {
 const { HostTools } = await import('../distribution/host-tools');
 const { Redactor } = await import('../src/main/config');
 const root = await mkdtemp(path.join(tmpdir(), 'ned-term-status-'));
 t.after(() => rm(root, { recursive: true, force: true }));
 const project = path.join(root, 'proj');
 await mkdir(project);
 const host = new HostTools(path.join(root, 'data'), path.join(root, 'res'), {
  project: async () => project,
  approve: async () => false,
  knowledge: () => undefined,
  redactor: new Redactor(),
 });
 t.after(() => host.close());
 const listed = JSON.parse(await host.call('terminal_status', {}, 'sess-1'));
 assert.deepEqual(listed, { jobs: [] });
 await assert.rejects(
  host.call('terminal_status', { id: 'not-a-uuid' }, 'sess-1'),
  /id를 생략하고 terminal_status를 호출/,
 );
 await assert.rejects(
  host.call('terminal_status', { id: '11111111-1111-4111-8111-111111111111' }, 'sess-1'),
  /현재 대화·프로젝트의 터미널 작업만 제어할 수 있습니다.*id를 생략/,
 );
 await assert.rejects(
  host.call('stop_terminal', {}, 'sess-1'),
  /실행 중인 터미널 작업이 없습니다/,
 );
});
