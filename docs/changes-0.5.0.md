# Ned 0.5.0 변경 사항

Ned `0.5.0`은 Zed 편집기 없이도 Windows 터미널과 **Orca** 같은 멀티 에이전트 오케스트레이터에서 Ned를 병렬 실행할 수 있는 **대화형 CLI 모드(`ned`)와 단발 실행(`ned run`)**을 도입한 정식 마이너 릴리스입니다.

## 주요 신규 기능

### 1. 대화형 CLI 모드 (`ned`) 및 단발 실행 (`ned run`)
- 설치 폴더에 무의존성 네이티브 Windows x64 콘솔 런처(`bin\ned.exe`)와 CLI 엔트리포인트(`resources\ned\cli.cjs`)를 추가하고, 설치 시 사용자 `PATH`(`HKCU\Environment\Path`)에 자동 등록합니다.
- 배치 파일(`.cmd`) 래퍼 대신 네이티브 콘솔 런처를 사용해 Windows 터미널과 Orca PTY에서 `Ctrl+C` 턴 중지가 `일괄 작업을 끝내시겠습니까 (Y/N)?` 프롬프트 없이 정상 동작합니다.
- 기존에 긴 사용자 `PATH`가 등록된 PC에서도 1024자 잘림 없이 안전하게 등록·제거하도록 Win32 UTF-16 레지스트리 API로 `PATH`를 갱신합니다.
- `ned` 대화형 TUI와 `ned run` 단발 실행 모두 번들된 OpenCode `2.4.4` CLI를 로컬 암호화 토큰 릴레이(`CliRelay` + `X-Ned-Client-Token`)로 Ned 호스트에 연결해, DPAPI 암호화 모델 설정·자동 스킬 50종 라우팅·HTTP 400 자동 압축 복구·OpenViking `0.5.7` 지식·개발 MCP 4종·Workspace Tools·`/skill-<id>`·`/mcp-<id>`를 그대로 사용합니다.

### 2. 멀티 에이전트 병렬 실행(Orca 연동) 및 세션별 정책 격리
- CLI 세션 전용 제어 플래그를 추가했습니다:
  - `--permission <ask|edits|full>` (해당 CLI 세션만 임시 오버라이드, 전역 설정 미변경)
  - `--read-only` (파일 수정·셸·빌드·Git 쓰기·데스크톱·지식 쓰기·사용자 MCP 차단)
  - `--no-subagents` (외부 오케스트레이터와의 이중 위임 방지)
  - `--no-memory` (OpenViking 자동 기억 회상·6턴 추출 제외)
  - `--non-interactive` (승인창·환경 선택창·내장 `question` 폼 대기 없이 즉시 거절/취소)
  - `-C, --cwd <dir>`, `--no-tray`, `ned host status | stop`
- `HostTools`에 `AsyncLocalStorage` 기반 호출 문맥 전파와 세션별 승인/중단 상태 및 프로젝트(worktree)별 `editQueue` 분리를 적용해, 여러 CLI 터미널을 서로 다른 worktree에서 병렬 실행해도 파일 수정 잠금이나 승인이 충돌하지 않습니다.
- `SidecarProxy`에서 클라이언트 토큰별 `location`/`session`/`fork`/`command`/`environment` 경계를 강제하고, `NativeRuntime` 내부의 단일 SSE 구독자가 CLI 턴 완료(자동 기억 추출)와 `--non-interactive` 폼 자동 취소를 처리합니다.
- CLI 실행 디렉터리(`cwd`)는 보호 경로를 제외한 경우 세션 생명주기 동안 임시 프로젝트(`ephemeralProjects`)로 자동 허용하며 `approved-projects.json`에는 저장하지 않습니다.

### 3. 헤드리스 호스트 수명 관리 및 GUI 승격
- `Ned.exe --headless` 모드를 추가해 Zed 없이도 단일 Ned 백그라운드 호스트를 자동 기동합니다(기본적으로 트레이 아이콘 유지, `--no-tray`로 숨김 가능).
- 헤드리스 실행 중 `Ned.exe`를 실행하면 기존 호스트가 그대로 Zed 편집기를 열어 GUI + CLI 공존 상태로 승격되며, Zed를 닫더라도 실행 중인 CLI 터미널이 남아 있으면 헤드리스로 전환해 CLI 작업을 보호합니다. 모든 CLI 종료 후에는 30초 유예 뒤 자동 종료합니다.
- 트레이의 **모든 자동 승인 해제 · 승인 요청으로 전환**을 누르면 활성 CLI 세션의 권한 오버라이드도 즉시 `ask`로 강등됩니다.

### 4. 상태 관제 바(HUD) 용어 정리 및 `[CLI]` 배지 추가
- 상태 관제 바의 지표 레이블을 `하위` → `Subagent`, `변경` → `수정 파일`, `훅` → `Hook`, `기억` → `지식`으로 정리하고, CLI 세션 행에 `CLI` 배지를 표시합니다.
- 트레이 **사용 안내** 하위 메뉴에 **CLI · 멀티 에이전트 안내**(`cli-guide.md`)를 추가했습니다.

## 업그레이드 및 보존
- `0.4.6 rebuild2` 등 이전 버전에서 제자리 업데이트할 때 기존 암호화 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록, 설치 폴더 내 개인 파일이 모두 보존됩니다.
- 업데이트 시에는 Zed 편집기, 열려 있는 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료한 뒤 설치 EXE를 실행하세요.
