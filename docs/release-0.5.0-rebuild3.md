# Ned 0.5.0 rebuild3

백그라운드 호스트 기동 시 **시스템 트레이 아이콘 우클릭 메뉴가 표시되지 않던 문제**와, Orca 오케스트레이터에서 워크트리를 **네이티브 채팅(Chat / ACP)**으로 열어 메시지를 보낼 때 발생하던 **"메시지가 전송되지 않았습니다"**(`Only Ned-managed tools and one selected project are allowed` / `OpenCode requires sign-in`) 문제를 함께 해결한 Windows x64 유지보수 리빌드입니다.

- **시스템 트레이 우클릭 메뉴 복구 (`--ned-background`)**: CLI·Orca가 백그라운드 호스트를 자동 기동할 때 Electron/Chromium 내장 스위치인 `--headless` 대신 Ned 전용 `--ned-background` / `--ned-no-tray` 인자와 `windowsHide: false`를 사용하도록 수정해, 백그라운드 기동 및 GUI 승격 이후에도 시스템 트레이 우클릭 메뉴·상태 관제 바(HUD)·관리 창이 정상 표시되도록 고쳤습니다.
- **Orca 네이티브 채팅(ACP) `session/new` 호환**: `ned acp` 세션에서 Orca가 `session/new`에 호스트 `mcpServers`나 `additionalDirectories`를 담아 보내더라도 세션을 중단하지 않고 안전하게 비워서 무시합니다(Ned 관리 도구 전용·단일 프로젝트 격리 경계는 그대로 유지).
- **오프라인 ACP 인증 오판 방지**: `initialize` 응답의 `authMethods`를 `[]`로 정리하고 `ned acp` 내부 오류 코드를 `-32603`으로 분리해, Orca가 오류를 `"OpenCode requires sign-in"`으로 오인해 채팅 프로세스를 종료하지 않도록 수정했습니다.
- **이전 `0.5.0` 리빌드 수정 사항 포함**: Windows CLI 키보드 입력 직접 콘솔 상속(`bin\ned.exe`), Ned TUI 브랜딩(`ned` 로고·`NED_CLI_VERSION`), Orca 버전 프로브(`2.4.4`) 및 워크스페이스 실행(`--standalone` + `OPENCODE_CONFIG_CONTENT`) 호환이 모두 포함됩니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 Zed 편집기, 실행 중인 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild3/docs/changes-0.5.0-rebuild3.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild3/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild3/docs/offline-setup.md)

설치 파일 61,141개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.5.0-rebuild2 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 110건이 통과했습니다. 사용자 PC의 Windows 10·11 GUI와 실제 사내 LLM 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/48726026241) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.5.0-rebuild3.md)
