# Ned 0.5.0 rebuild 3 변경 사항

Ned `0.5.0 rebuild 3`은 다음 두 가지 현장 문제를 해결한 유지보수 리빌드입니다.
1. CLI·Orca로 백그라운드 호스트가 기동된 뒤 **Windows 시스템 트레이 아이콘 우클릭 메뉴가 표시되지 않던 문제**
2. Orca 오케스트레이터에서 워크트리를 **네이티브 채팅(Chat / ACP)**으로 열었을 때 `"메시지가 전송되지 않았습니다"` 오류(`Only Ned-managed tools and one selected project are allowed` / `OpenCode requires sign-in`)로 대화를 시작하지 못하던 문제

## 주요 수정 사항

### 1. 백그라운드 호스트 기동 시 시스템 트레이 우클릭 메뉴 미표시 해결 (`--ned-background`)
- **원인**: `ned` CLI나 Orca가 백그라운드 호스트를 자동 기동할 때 `Ned.exe --headless` 인자를 전달했는데, `--headless`가 Electron 내부 Chromium의 내장 헤드리스 스위치(`switches::kHeadless`)와 충돌했습니다. Chromium 헤드리스 모드로 기동된 호스트는 시스템 트레이 아이콘은 표시하지만 우클릭 컨텍스트 메뉴와 Chromium Views UI를 투명하게(보이지 않게) 렌더링하며(`electron/electron#48982`), 이후 GUI로 승격해도 같은 프로세스가 헤드리스 상태를 유지했습니다.
- **수정**: 백그라운드 호스트 전용 인자를 `--ned-background` / `--ned-no-tray`로 분리해 Chromium의 `--headless` 스위치를 전달하지 않도록 변경했고, GUI 서브시스템 실행 파일인 `Ned.exe` 기동 시 `windowsHide: false`로 불필요한 `SW_HIDE` 플래그 전달을 제거했습니다.

### 2. Orca 네이티브 채팅(ACP) `session/new` 외부 MCP·추가 경로 안전 정리
- **원인**: Orca 네이티브 채팅은 `session/new` 호출 시 Orca 호스트 MCP 서버 목록(`mcpServers`)이나 추가 경로(`additionalDirectories`)를 함께 실어 보낼 수 있으며, 기존 `agent.ts`가 이를 즉시 오류로 거절해 세션 시작이 실패했습니다.
- **수정**: `ned acp`(`NED_ACP_CLI_TOKEN`) 경로에서는 외부 `mcpServers`와 `additionalDirectories`를 오류로 중단하는 대신 빈 값으로 제거(strip)한 뒤 세션을 엽니다. Ned가 관리하는 도구만 실행하고 단일 작업 폴더 범위만 허용하는 보안 경계와, Zed 직접 실행 시의 기존 검증 동작은 그대로 유지합니다.

### 3. 오프라인 ACP 인증 오판 방지 (`authMethods` 정리 및 오류 코드 분리)
- **원인**: `agent.ts`가 `initialize` 응답에 `opencode-login` 인증 수단을 그대로 노출하고, 내부 오류에 ACP 규격상 `AUTH_REQUIRED`에 해당하는 `-32000` 코드를 반환해 Orca가 이를 `"OpenCode requires sign-in"`으로 오인하고 프로세스를 강제 종료(`host-stop`)했습니다.
- **수정**: 오프라인 Ned는 `settings.enc.json`으로 사전 인증되므로 `initialize` 응답의 `authMethods`를 `[]`로 비우고, `ned acp` 경로의 내부 오류 코드를 일반 내부 오류(`-32603`)로 분리했습니다.

## 업그레이드 및 보존
- `0.5.0-rebuild2` 또는 이전 버전에서 제자리 업데이트할 때 암호화 모델 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록, 설치 폴더 내 개인 파일이 모두 보존됩니다.
- 업데이트 전 Zed 편집기, 열려 있는 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료한 뒤 설치 EXE를 실행하세요(이미 트레이 우클릭이 열리지 않는 상태라면 터미널에서 `ned host stop` 또는 작업 관리자에서 `Ned.exe`를 종료한 뒤 설치하세요).
