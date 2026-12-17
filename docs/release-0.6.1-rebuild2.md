# Ned 0.6.1 rebuild2

Orca·외부 편집기·터미널에서 여러 프로젝트 세션을 사용할 때 `Ned.exe` 프로세스가 과도하게 누적되고, Orca 종료 후에도 자식 프로세스나 백그라운드 호스트가 남던 문제를 해결한 Windows x64 순수 로컬 AI 하네스 유지보수 리빌드입니다.

- **Windows Job Object(`KILL_ON_JOB_CLOSE`) 적용**: `bin\ned.exe`가 띄우는 세션 자식 프로세스(`agent.cjs`, `opencode-cli.exe`, `cli.cjs` 릴레이)를 커널 Job Object로 묶어, Orca가 종료되거나 `ned.exe`가 강제 종료돼도 고아 프로세스가 남지 않도록 개선했습니다. 공유 백그라운드 호스트(`Ned.exe --ned-background`)는 Job 밖에 유지됩니다.
- **`ned acp` 임대 핸드오프로 세션당 `Ned.exe` 2개 → 1개 축소**: `cli.cjs --internal-prepare acp`가 임대를 `agent.cjs`로 넘기고 즉시 종료(`keepHelper: false`)하도록 바꿔, Orca 채팅·Zed ACP 세션마다 불필요하게 상주하던 중간 `Ned.exe` 헬퍼 프로세스를 없앴습니다. 미수령 임대는 30초 후 자동 만료됩니다.
- **`agent.cjs` 종료 안전장치 보강**: `stdin` 종료, 호스트 연결 끊김, 종료 신호 수신 시 유휴 핸들에 묶여 좀비로 남지 않고 제한 시간 내 확실히 종료되도록 보완했습니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 시스템 트레이의 Ned와 실행 중인 Ned CLI·ACP 세션(`ned host stop --force`)을 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1-rebuild2/docs/changes-0.6.1-rebuild2.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1-rebuild2/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1-rebuild2/docs/offline-setup.md)

설치 파일 61,148개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.6.1-rebuild1 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 115건이 통과했습니다. 사용자 PC의 Windows 10·11 GUI와 실제 사내 LLM 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/49992613983) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.6.1-rebuild2.md)
