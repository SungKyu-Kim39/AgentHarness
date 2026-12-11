# Ned 0.5.0 rebuild 1 변경 사항

Ned `0.5.0 rebuild 1`은 정식 `0.5.0`에서 확인된 Windows CLI 입력 불능 문제, TUI의 OpenCode 브랜딩 노출 문제, 그리고 Orca 오케스트레이터에서 `opencode` 에이전트 명령을 `ned`로 지정했을 때 모델 목록을 불러오지 못하던 문제를 모두 수정한 유지보수 리빌드입니다.

## 주요 수정 사항

### 1. Windows CLI 키보드 입력·조작 복구 (CUI 직접 상속 구조)
- **원인**: `0.5.0`에서는 콘솔 런처(`bin\ned.exe`)가 GUI 서브시스템 실행 파일(`Ned.exe`)을 중간 실행한 뒤 그 하위에서 콘솔 앱(`resources\opencode-cli.exe`)을 띄워, Windows ConPTY 입력 핸들이 끊어지는 문제가 있었습니다.
- **수정**: `resources\ned\cli.cjs`에 `--internal-prepare` 준비 단계를 분리하고, 네이티브 콘솔 앱 `bin\ned.exe`가 준비 스펙(`NED_CLI_SPEC`)을 받은 뒤 `resources\opencode-cli.exe`를 **직접** 콘솔 상속(`Stdio::inherit`)으로 실행하도록 재구성했습니다.
- 콘솔 입출력 모드 저장·복원(`ConsoleModeGuard`)과 자식 실행 중 `Ctrl+C` 전달 제어를 적용했으며, TUI 종료 시 헬퍼 리스(stdin EOF)가 닫히면서 `CliRelay`와 CLI 세션이 자동으로 정리됩니다.

### 2. CLI/TUI의 Ned 브랜드·버전 통일
- 고정된 OpenCode `2.4.4` TUI 소스 13개 파일을 SHA-256 검증 후 결정적으로 패치해 빌드한 Ned 전용 `resources\opencode-cli.exe`를 번들합니다.
- 홈 화면의 `open code` 로고를 4행 `ned` 워드마크로 교체하고, 버전 표시는 내부 호환성 값(`2.4.4`)을 유지한 채 `NED_CLI_VERSION`(`Ned 0.5.0 · rebuild 1`)을 출력하도록 분리했습니다.
- 터미널 창 제목(`Ned` / `Ned | ...`), 종료 시 재개 안내(`ned -s <id>`), 권한·크래시·종료 문구까지 모두 `Ned` 기준으로 통일했습니다.

### 3. Orca `opencode` 에이전트 모델 목록 조회 및 `--model` 호환
- `ned models [provider] [--refresh] [--verbose]` 명령과 호스트 RPC(`cli/models`)를 추가해 설정된 사내 LLM 모델 목록을 `providerID/id` 형식으로 출력합니다(Orca 터미널 모드 모델 조회 호환).
- `ned acp [옵션]` 명령을 추가하고, CLI 발급 토큰(`NED_ACP_CLI_TOKEN`)으로 인증된 ACP 피어에 한해 GUI 승인 팝업 없이 일시적 프로젝트 범위(`ephemeralProjects`)로 `session/new`를 허용하고 종료 시 회수합니다(Orca 채팅/ACP 모드 모델 조회 호환, `approved-projects.json` 미오염, 보호 경로·드라이브 루트 차단 유지).
- `ned mini [옵션]`과 `ned --model <provider/model>` / `--agent <mode>` 지정을 지원하며, Orca가 `--print-logs`, `--log-level`이나 사용자 지정 Ned 옵션 뒤에 `models`/`acp`를 붙이는 호출 형식도 정상 파싱합니다.

## 업그레이드 및 보존
- 기존 `0.5.0` 또는 이전 버전에서 제자리 업데이트할 때 암호화 모델 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록, 설치 폴더 내 개인 파일이 모두 보존됩니다.
- 업데이트 전 Zed 편집기, 열려 있는 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료한 뒤 설치 EXE를 실행하세요.
