# Ned 0.5.0 rebuild 2 변경 사항

Ned `0.5.0 rebuild 2`는 Orca 오케스트레이터에서 `opencode` 에이전트 명령을 `ned`로 지정했을 때 모델 목록이 불러와지지 않던 문제(`"opencode 모델이 아직 불러와지지 않았습니다"`)와 워크스페이스 생성 시 OpenCode 2.x 실행 옵션 호환 문제를 해결한 유지보수 리빌드입니다.

## 주요 수정 사항

### 1. Orca 버전 프로브 호환 (`ned --version`)
- **원인**: Orca는 모델 목록을 불러오기 전에 `ned --version`을 실행해 최소 버전(`1.18.31` / `2.0.14`)을 검사하며, 워크스페이스 생성 시에도 `parseOpenCodeCliVersion`으로 OpenCode 버전 문자열을 확인합니다. 기존 `ned --version`이 `Ned 0.5.0`을 출력해 Orca가 이를 `0.5.0 < 1.18.31`(`tooOld`)로 거절하고 `ned acp` 모델 조회 자체를 시작하지 못했습니다.
- **수정**:
  - `OPENCODE_CLIENT=acp` 또는 `OPENCODE_ENABLE_QUESTION_TOOL` 환경 변수가 있거나, 비대화형 파이프 출력(`!TTY`)에서 `ORCA_*` 환경 변수 또는 Windows 조상 프로세스(`Orca.exe` / `orcad.exe` / `orca-*.exe`)가 감지되면 Ned에 번들된 실제 OpenCode 엔진 버전(`2.4.4`)을 반환합니다.
  - 일반 CMD·PowerShell·Windows Terminal·Orca 내장 터미널에서 사용자가 직접 `ned --version`을 실행할 때는 기존과 동일하게 `Ned 0.5.0`을 출력합니다.

### 2. Orca OpenCode 2.x 워크스페이스 실행 (`--standalone` + `OPENCODE_CONFIG_CONTENT`) 안전 호환
- Orca가 선택한 모델로 OpenCode 2.x 워크스페이스를 띄울 때 전달하는 `--standalone` 플래그를 오류 없이 수용하되, 하위 `opencode-cli.exe`에는 절대 전달하지 않고 항상 Ned의 인증 `CliRelay`를 경유하도록 보안 경계를 유지합니다.
- `OPENCODE_CONFIG_CONTENT` JSON에서는 검증된 `provider/model` 문자열만 추출해 초기 `--model`로 적용하고 나머지 외부 설정 필드는 무시하며, `opencode-cli.exe` 실행 환경에서 `OPENCODE_CONFIG_CONTENT`를 제거합니다.

## 업그레이드 및 보존
- `0.5.0-rebuild1` 또는 이전 버전에서 제자리 업데이트할 때 암호화 모델 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록, 설치 폴더 내 개인 파일이 모두 보존됩니다.
- 업데이트 전 Zed 편집기, 열려 있는 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료한 뒤 설치 EXE를 실행하세요.
