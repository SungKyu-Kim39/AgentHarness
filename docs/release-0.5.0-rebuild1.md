# Ned 0.5.0 rebuild1

정식 `0.5.0`의 CLI 실행 시 확인된 **Windows CLI 키보드 입력 먹통 문제**, **TUI의 OpenCode 로고·버전 노출 문제**, 그리고 **Orca에서 `opencode` 에이전트 명령을 `ned`로 지정했을 때 모델 목록을 불러오지 못하던 문제**를 모두 수정한 Windows x64 유지보수 리빌드입니다.

- **Windows CLI 키보드 입력·조작 복구**: `resources\ned\cli.cjs --internal-prepare`로 호스트 준비 단계를 분리하고, 네이티브 콘솔 앱 `bin\ned.exe`가 GUI 서브시스템 `Ned.exe`를 거치지 않고 `resources\opencode-cli.exe`를 직접 콘솔 상속(`Stdio::inherit`)으로 실행하도록 재구성했습니다. 콘솔 입출력 모드 저장·복원 및 `Ctrl+C` 전달 제어를 함께 적용했습니다.
- **CLI/TUI Ned 브랜딩 통일**: 고정된 OpenCode `2.4.4` TUI 소스 13개 파일을 SHA-256 검증 후 결정적으로 패치해 빌드한 Ned 전용 `opencode-cli.exe`를 번들합니다. 홈 화면 `ned` 로고, `NED_CLI_VERSION`(`Ned 0.5.0 · rebuild 1`) 버전 표시, 터미널 창 제목(`Ned` / `Ned | ...`), 종료 재개 안내(`ned -s ...`), 권한·크래시 문구를 모두 `Ned`로 통일했습니다.
- **Orca `opencode` 에이전트 모델 조회 및 `--model` 호환**: `ned models`, `ned acp`, `ned mini` 하위 명령과 호스트 `cli/models` RPC를 추가했습니다. Orca 터미널 모드의 `ned models` 목록 조회와 Orca 채팅 모드의 `ned acp` (`NED_ACP_CLI_TOKEN` 인증 기반 GUI 팝업 없는 일시 프로젝트 범위 `session/new` 및 종료 시 자동 해제)를 모두 지원하며, `ned --model <provider/model>` 및 `--agent` 전달도 지원합니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 Zed 편집기, 실행 중인 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild1/docs/changes-0.5.0-rebuild1.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild1/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild1/docs/offline-setup.md)

설치 파일 61,133개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.5.0 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 109건이 통과했습니다. 사용자 PC의 Windows 10·11 GUI와 실제 사내 LLM 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/48688284605) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.5.0-rebuild1.md)
