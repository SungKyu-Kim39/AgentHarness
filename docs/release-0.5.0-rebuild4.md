# Ned 0.5.0 rebuild4

Orca 오케스트레이터에서 **`ned` 에이전트가 `orchestration` 스킬과 `orca` CLI를 사용할 수 있도록** 보완하고, 세션 도중 **`ned_host_terminal_status` / `ned_host_run_terminal` 도구가 `"Invalid uuid"` 이후 에이전트 재시작 전까지 계속 실패하던 문제**를 근본 해결한 Windows x64 유지보수 리빌드입니다.

- **Orca 오케스트레이터(`orchestration` / `orca-cli`) 지원**: Orca가 기동한 CLI/ACP 세션에서만 `%USERPROFILE%\.agents\skills` 안의 `orchestration`·`orca-cli` 화이트리스트 스킬, `/orchestration` 슬래시 명령, `OPENCODE_CONFIG_DIR/AGENTS.md` 상시 지침, 세션별 `ORCA_*` 환경·CLI `PATH`를 격리 전달합니다(Zed GUI 및 타 세션·개인 외부 스킬 격리 유지).
- **터미널 도구 영구 실패·교착 해결**:
  - `OwnedCommand`를 세션별로 분리하고, 취소 후 지연 종료된 자식 프로세스가 `exit`/`close`되면 잠금이 자동 해제되도록 자가 복구를 적용했습니다.
  - `run_terminal`이 기본 5초(`waitMs`, 최대 30초) 인라인 완료 대기를 수행하고, 실행 중 충돌 오류에 활성 작업 ID를 함께 안내합니다.
  - `terminal_status` / `stop_terminal`에서 `id`를 생략해 활성 작업을 자동 조회·중지할 수 있으며, 잘못된 UUID 입력 시 원시 오류 대신 복구 안내를 반환하고 완료 작업 보존 상한을 256건으로 늘렸습니다.
- **이전 `0.5.0` 리빌드 수정 사항 포함**: 백그라운드 호스트 시스템 트레이 우클릭 메뉴(`--ned-background`), Orca 네이티브 채팅(ACP) 호환, Windows CLI 직접 콘솔 입력(`bin\ned.exe`), Ned TUI 브랜딩이 모두 포함됩니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 Zed 편집기, 실행 중인 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild4/docs/changes-0.5.0-rebuild4.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild4/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0-rebuild4/docs/offline-setup.md)

설치 파일 61,144개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.5.0-rebuild3 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 112건이 통과했습니다. 사용자 PC의 Windows 10·11 GUI와 실제 사내 LLM 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/49202494250) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.5.0-rebuild4.md)
