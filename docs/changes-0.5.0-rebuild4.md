# Ned 0.5.0 rebuild 4 변경 사항

Ned `0.5.0 rebuild 4`는 다음 두 가지 현장 문제를 해결한 유지보수 리빌드입니다.
1. **Orca 오케스트레이터에서 `ned` 에이전트가 `orchestration` 스킬과 Orca CLI를 사용할 수 없던 문제**
2. **세션 도중 `ned_host_terminal_status`가 `"Invalid uuid"` / `"현재 대화·프로젝트의 터미널 작업만 제어할 수 있습니다."`로 실패한 뒤 모든 `ned_host_run_terminal` 호출이 에이전트 재시작 전까지 계속 실패하던 문제**

## 주요 수정 사항

### 1. Orca 오케스트레이터(`orchestration` / `orca-cli`) 연동 지원
- **원인**:
  1. Ned의 오프라인 스킬 로더(`OfflineSkills`)가 `%USERPROFILE%\.agents\skills\orchestration` 경로를 읽지 않고, 외부 스킬 설명 길이 상한(1024자)과 슬래시 명령(`/orchestration`) 확장 경로도 빠져 있었습니다.
  2. Orca가 채팅 세션별로 전달하는 `OPENCODE_CONFIG_DIR/AGENTS.md` 상시 지침과 `ORCA_TERMINAL_HANDLE`·`ORCA_AGENT_SESSION_ID`·`ORCA_AGENT_LAUNCH_TOKEN`·`ORCA_BOT_TOOLS_TOKEN`·Orca CLI `PATH`가 `ned acp` / `TerminalJobs`까지 이어지지 않아, 에이전트가 `orchestration` 스킬을 읽거나 `orca orchestration` 명령을 실행할 수 없었습니다.
- **수정**:
  - **Orca 세션 한정 화이트리스트 스킬 로드**: `ORCA_*` 환경이 감지된 CLI/ACP 세션에서만 `%USERPROFILE%\.agents\skills` 안의 `orchestration`·`orca-cli` 두 스킬만 `read_skill`·`skill_catalog`·자동 스킬 라우팅·`/orchestration` 슬래시 명령으로 노출합니다. Zed GUI 세션이나 일반 터미널, 그리고 `~/.agents/skills` 안의 다른 개인 스킬에는 절대 접근하지 않습니다.
  - **상시 지침(`AGENTS.md`) 안전 주입**: `ned acp` 시작 시 `OPENCODE_CONFIG_DIR/AGENTS.md`(심볼릭 링크가 아닌 일반 파일, 64 KiB 이하)를 확인해 세션의 첫 `session/prompt`에 한 번만 선행 전달합니다.
  - **세션별 `ORCA_*` 환경·`PATH` 격리 전달**: 공유 `Ned.exe` 호스트의 `ORCA_*` 변수는 터미널 환경에서 제거해 Zed나 다른 탭으로 누수되지 않게 막고, 호출한 Orca CLI/ACP 세션의 검증된 `ORCA_*` 변수(`ORCA_OPENCODE_*`, `ORCA_DATA_ACCOUNT_*` 제외)와 Orca CLI 실행 경로만 해당 세션의 `run_terminal` 자식 프로세스에 오버레이합니다.

### 2. 터미널 도구(`run_terminal` / `terminal_status` / `stop_terminal`) 영구 실패 및 교착 해결
- **원인**:
  1. **단일 실행 교착 + 실행 중 작업 ID 미노출**: `run_terminal`이 시작 직후 0ms 만에 `running` 상태를 반환했고, 같은 세션에서 이전 명령이 끝나지 않은 상태에서 새 `run_terminal`을 호출하면 실행 중인 작업 ID를 알려주지 않고 거절했습니다. 이후 문맥 압축 등으로 모델이 UUID를 잃으면 비-UUID 문자열을 넘겨 `"Invalid uuid"`가 발생하거나 오래된·추방된(64건 상한) UUID를 넘겨 `"현재 대화·프로젝트의 터미널 작업만 제어할 수 있습니다."` 오류가 반복되며 새 명령을 영구히 실행할 수 없었습니다.
  2. **호스트 전역 `OwnedCommand.uncertain` 영구 잠금**: 모든 세션이 단일 `OwnedCommand` 인스턴스를 공유했고, 취소된 명령의 종료 확인이 8초를 넘겨 `uncertain = true`가 한 번 설정되면 자식 프로세스가 뒤늦게 종료되더라도 플래그가 해제되지 않아 `Ned.exe`를 완전히 재시작하기 전까지 모든 세션의 `run_terminal`이 영구 차단됐습니다.
- **수정**:
  - **세션별 `OwnedCommand` 분리 및 자동 자가 복구**: `TerminalJobs`가 세션별 `OwnedCommand`를 관리하고, 불확정 상태를 영구 불리언 대신 `unconfirmed: Set<ChildProcess>`로 추적해 자식 프로세스가 뒤늦게라도 `exit`/`close`되면 즉시 잠금을 해제합니다.
  - **인라인 완료 대기(`waitMs`, 기본 5초)**: `run_terminal`이 짧은 명령의 완료를 기본 5초(최대 30초)까지 바로 기다려 첫 호출에서 `finished` 결과와 출력을 즉시 반환합니다.
  - **실행 중 작업 ID 노출 및 `id` 생략 조회·중지**: 이미 명령이 실행 중일 때 오류 메시지에 실행 중인 작업 ID와 셸 이름을 함께 안내하며, `terminal_status`와 `stop_terminal`에서 `id`를 생략하면 현재 대화의 실행 중 작업 또는 최근 작업 목록을 자동 조회·중지합니다. 비-UUID 입력 시에도 원시 Zod 오류 대신 복구 방법을 안내하고, 완료 작업 보존 한도를 64건에서 256건으로 확대했습니다.

## 업그레이드 및 보존
- `0.5.0-rebuild3` 또는 이전 버전에서 제자리 업데이트할 때 암호화 모델 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록, 설치 폴더 내 개인 파일이 모두 보존됩니다.
- 업데이트 전 Zed 편집기, 열려 있는 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료한 뒤 설치 EXE를 실행하세요.
