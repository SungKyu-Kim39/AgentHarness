# Ned 0.6.1 rebuild 2 변경 사항

Ned `0.6.1 rebuild 2`는 Orca·외부 편집기·터미널에서 여러 프로젝트에 걸쳐 Ned를 사용할 때 작업관리자에 `Ned.exe` 프로세스가 과도하게 누적되고, Orca 종료 후에도 자식 프로세스나 백그라운드 호스트가 남던 문제를 해결한 유지보수 리빌드입니다.

## 주요 수정 사항

### 1. Windows Job Object(`KILL_ON_JOB_CLOSE`) 적용으로 고아 프로세스 차단
- **원인**: `bin\ned.exe`(`distribution/ned/cli-launcher/main.rs`)가 자식 프로세스(`cli.cjs`, `agent.cjs`, `opencode-cli.exe`)를 실행할 때 Windows Job Object로 묶지 않아, Orca 종료나 강제 종료(`TerminateProcess`) 시 자식 프로세스가 고아로 남아 호스트의 `cliPeers > 0` 상태를 유지하며 자동 종료(30초 유예)까지 막는 경우가 있었습니다.
- **수정**:
  - `cli-launcher/main.rs`에 `ChildJobObject`(`CreateJobObjectW` + `SetInformationJobObject(JOB_OBJECT_LIMIT_KILL_ON_JOB_CLOSE)`)를 추가해 `ned.exe`가 띄우는 세션 자식 프로세스를 모두 Job Object에 할당했습니다.
  - Job Object는 `cli.cjs`가 `NED_CLI_SPEC:`을 출력한 뒤에 생성·할당하므로, 백그라운드에서 자동 기동된 공유 `Ned.exe --ned-background` 호스트는 Job 밖에 유지되면서 개별 세션의 자식(`agent.cjs`, `opencode-cli.exe`, `cli.cjs` 릴레이)만 `ned.exe` 종료와 함께 커널 수준에서 즉시 정리됩니다.

### 2. `ned acp` 임대 핸드오프로 세션당 `Ned.exe` 프로세스 절반 축소
- **원인**: 기존 `ned acp` 경로에서는 `cli.cjs --internal-prepare acp`가 `agent.cjs`를 실행한 뒤에도 `cli/attach` 임대를 유지하기 위해 `waitForLeaseRelease()`로 계속 상주해, ACP 세션 1개당 `Ned.exe`가 2개(`cli.cjs` + `agent.cjs`)씩 실행됐습니다.
- **수정**:
  - `AgentOwner`(`distribution/ned/owner.ts`)에 `clientKind: 'acp'` 전용 임대 핸드오프(`handoff: true`, 미수신 시 30초 자동 만료, 중복 수령 차단)를 추가했습니다.
  - `cli.ts`는 `ned acp` 준비 직후 `keepHelper: false`로 임대를 넘기고 즉시 종료하며, `cli-launcher/main.rs`가 헬퍼를 바로 회수합니다. 이후 `agent.cjs`가 `hello { token, cliToken }`으로 임대를 인수해 종료 시 `cliPeers`와 임시 프로젝트 권한이 곧바로 해제됩니다.
  - `agent.ts`에도 `stdin` 종료(`end`/`close`/`error`), 호스트 연결 끊김(`peer.onClose`), `SIGTERM`/`SIGHUP` 시 제한 시간 내 확실히 프로세스를 종료하는 안전장치를 추가했습니다.

### 3. 회귀 테스트 보강
- `distribution/ned/cli-launcher/main.rs`: `keepHelper: false` 파싱과 Windows `JobObjectExtendedLimitInformation` 구조체 크기(64B/144B)·생성 단위 테스트를 추가했습니다.
- `tests/cli-tui-branding.test.mjs`: 실제 컴파일한 Rust 런처에서 `keepHelper: false` 시 자식이 실행 중일 때 헬퍼가 먼저 종료되는 동작을 검증합니다.
- `tests/host-lifecycle.test.ts`: `AgentOwner` ACP 임대 핸드오프 수령, 중복 토큰 차단, 에이전트 종료 시 해제, 미수령 임대 자동 만료를 검증합니다.
- `tests/cli-integration.test.ts`: `ned acp` 준비 헬퍼의 즉시 종료와 에이전트 종료 시 `cliPeerCount === 0` 복귀, 그리고 설치된 Windows `bin\ned.exe`를 강제 종료했을 때 Job Object가 자식 프로세스를 즉시 종료하는 E2E 검증을 추가했습니다.

## 업그레이드 및 보존
- 업데이트 전 시스템 트레이의 Ned와 실행 중인 Ned CLI·ACP 세션(`ned host stop --force`)을 모두 종료한 뒤 `Ned-0.6.1-rebuild2-win-x64.exe`를 실행하세요.
- `0.6.1-rebuild1`에서 제자리 업데이트 시 `%APPDATA%\Ned`의 암호화 설정·권한·대화·OpenViking 지식·기억·글로벌 스킬·사용자 MCP 등록과 설치 폴더 내 개인 파일은 모두 보존됩니다.
