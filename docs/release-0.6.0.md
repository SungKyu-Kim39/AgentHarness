# Ned 0.6.0

내장 Zed 편집기(`Ned-editor.exe`)를 제거하고, **Ned를 순수 로컬 AI 하네스(트레이 호스트 + 네이티브 CLI + ACP 서버)**로 전환한 정식 릴리스입니다. 기존 Ned의 모든 사내 모델·스킬·OpenViking·MCP·보안 경계를 100% 유지하면서, 개인 순정 Zed·Orca·터미널과 충돌 없이 자유롭게 연결해 사용할 수 있습니다.

- **순수 로컬 AI 하네스 전환**: 설치본에서 내장 Zed(`resources/zed/` 약 270 MB)와 개인 Zed 충돌 검사를 제거했습니다. 이제 개인 순정 Zed를 켠 상태에서 Ned 호스트와 `ned acp`를 동시에 실행할 수 있습니다.
- **트레이 상주 호스트 및 즉시 종료 UX**: 바탕화면/시작 메뉴에서 `Ned.exe`를 실행하면 트레이 상주 모드로 부팅해 **상태 관제 바(HUD)**를 자동으로 열어 주며, 트레이 메뉴에 **`Ned 종료`**와 **`Zed 외부 에이전트(ACP) 설정 복사`**를 제공합니다. `ned` CLI·Orca가 자동 기동한 백그라운드 호스트는 기존처럼 30초 유휴 후 자동 종료됩니다.
- **순정 Zed · Orca ACP 연동 완성**: `ned acp`로 순정 Zed(`agent_servers`)와 Orca 네이티브 채팅을 모두 지원하며, 상태 관제 바에서 `ACP` / `CLI` 배지를 구분해 표시하고 멀티 프로젝트 세션 바인딩과 실시간 미저장 버퍼 보호를 유지합니다.
- **기존 핵심 기능 및 최근 수정 모두 포함**: 사내 LLM 암호화·멀티모델 라우팅, 자동 스킬 50종, 문맥 초과 HTTP 400 자동 압축 복구, OpenViking 0.5.7 지식·기억·Studio, 개발 MCP 4종·사용자 MCP 관리, Orca 오케스트레이터(`orchestration`/`orca-cli`) 지원, 터미널 도구(`run_terminal`/`terminal_status`) 영구 실패·교착 해결이 모두 포함됩니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. `0.5.0-rebuild4` 등 이전 버전에서 업데이트할 때는 실행 중인 이전 내장 Zed, Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬·사용자 MCP 등록은 유지되고 이전 내장 Zed 파일만 깔끔하게 정리됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.0/docs/changes-0.6.0.md) · [CLI · Zed · Orca 연결 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.0/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.0/docs/offline-setup.md)

설치 파일 61,130개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.5.0-rebuild4 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 101건이 통과했습니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/49256335990) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.6.0.md)
