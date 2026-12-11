# Ned 0.5.0 rebuild2

Orca 오케스트레이터에서 `opencode` 에이전트 명령을 `ned`로 지정했을 때 발생하던 **"opencode 모델이 아직 불러와지지 않았습니다"** 문제와 워크스페이스 생성 시 OpenCode `2.x` 실행 옵션(`--standalone` + `OPENCODE_CONFIG_CONTENT`) 호환 문제를 해결한 Windows x64 유지보수 리빌드입니다.

- **Orca 버전 프로브 호환 (`ned --version`)**: Orca가 모델 카탈로그 조회(`OPENCODE_CLIENT=acp`)나 워크스페이스 생성(`Orca.exe` / `orcad.exe` 파이프 호출) 시 `ned --version`을 프로브하면 Ned 내장 엔진 버전(`2.4.4`)을 반환해 `tooOld` 거절 없이 `ned acp` 모델 목록 조회가 정상 동작합니다. 사용자가 터미널에서 직접 `ned --version`을 실행할 때는 기존처럼 `Ned 0.5.0`을 출력합니다.
- **Orca 워크스페이스 모델 실행 호환**: Orca가 전달하는 `--standalone` 플래그와 `OPENCODE_CONFIG_CONTENT` JSON에서 검증된 `provider/model` 선택자만 안전하게 추출해 Ned `CliRelay` 경유 실행(`--model`)에 반영하며, `--standalone`이나 외부 설정 필드는 하위 엔진으로 전달하지 않습니다.
- **`0.5.0 rebuild 1` 수정 사항 포함**: Windows CLI 키보드 입력 직접 콘솔 상속 구조(`bin\ned.exe`), Ned TUI 브랜딩(`ned` 로고·`NED_CLI_VERSION`), `ned models` / `ned acp` / `ned mini` 하위 명령이 모두 포함됩니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 Zed 편집기, 실행 중인 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild2/docs/changes-0.5.0-rebuild2.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild2/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild2/docs/offline-setup.md)

설치 파일 61,138개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.5.0-rebuild1 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 109건이 통과했습니다. 사용자 PC의 Windows 10·11 GUI와 실제 사내 LLM 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/48706142832) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.5.0-rebuild2.md)
