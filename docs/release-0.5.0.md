# Ned 0.5.0

Windows 터미널(Windows Terminal, PowerShell, CMD)과 **Orca** 같은 멀티 에이전트 오케스트레이터에서 Ned를 병렬 실행할 수 있는 **대화형 CLI 모드(`ned`) 및 단발 실행(`ned run`)**을 추가한 Windows x64 정식 릴리스입니다.

- **대화형 CLI (`ned`) 및 단발 실행 (`ned run`)**: 무의존성 네이티브 콘솔 런처(`bin\ned.exe`)를 설치하고 사용자 `PATH`에 자동 등록합니다(1024자 이상 긴 `PATH` 비파괴 보존). `Ctrl+C` 턴 중지, `/skill-<id>`·`/mcp-<id>` 슬래시 명령, 자동 스킬 50종 라우팅, HTTP 400 자동 압축 복구, OpenViking `0.5.7` 지식·기억, 개발 MCP 4종과 Workspace Tools를 터미널에서 그대로 사용합니다.
- **멀티 에이전트 병렬 격리(Orca 연동)**: `--permission <ask|edits|full>`, `--read-only`, `--no-subagents`, `--no-memory`, `--non-interactive`, `-C/--cwd` 옵션과 세션별 `HostTools` 승인/편집 큐 분리를 통해 여러 독립 Git worktree에서 `ned`를 병렬 실행할 수 있습니다.
- **헤드리스 호스트(`Ned.exe --headless`) 및 GUI 승격**: Zed 없이 백그라운드 호스트를 자동 기동하고(`ned host status | stop`), `Ned.exe` 실행 시 GUI+CLI 공존 상태로 전환합니다.
- **상태 관제 바(HUD) 개선**: 레이블을 `Subagent` · `수정 파일` · `Hook` · `지식`으로 정리하고 CLI 세션에 `CLI` 배지를 표시합니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 Zed 편집기, 실행 중인 Ned CLI 터미널(`ned host stop`), 시스템 트레이의 Ned를 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0/docs/changes-0.5.0.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.5.0/docs/offline-setup.md)

설치 파일 61,132개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.4.6-rebuild2 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 107건이 통과했습니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/48252808648) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.5.0.md)
