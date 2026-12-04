# Ned 0.4.6 rebuild2

`0.4.6 rebuild1`의 안정화된 엔진·호스트·Zed `1.31.0` 구성을 유지하면서, 설치본 내 트레이 메뉴(**사용 안내 → Ned 통합 사용 가이드** 등)에 포함되는 사용자 설명서를 전면 최신화한 Windows x64 정식 릴리스입니다.

- 기본 스킬 상세 사전을 현재 배포 구성인 **50종(`01`~`50`)**과 **개발 MCP 4종(Serena·Git·Playwright·DuckDB Local)** 기준으로 1:1 동기화하고, 자동 문서 검증([verify-current-docs.mjs](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.6-rebuild2/scripts/verify-current-docs.mjs))을 강화했습니다.
- 전체 안내 문서와 런타임 메시지에서 **`직원` → `사용자`**, 일반 모델 지칭 **`Qwen 모델` → `사내 LLM 모델`**로 용어를 통일했습니다.
- 사용자 설치 안내에서 관리자 전용 TGZ 해제 단계를 빼고, 전달받은 **설치 EXE 1개 + 설정 JSON(`agent-config.json`) 1개** 기준 절차로 단순화했습니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 Ned와 개인 Zed를 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.6-rebuild2/docs/changes-0.4.6-rebuild2.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.6-rebuild2/docs/offline-setup.md)

설치 파일 61,124개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.4.6-rebuild1 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 99건이 모두 통과했습니다(제외 0건, 실패 0건). 사용자 PC의 Windows 10·11 실제 GUI와 사내 LLM 모델·외부망 차단 환경은 현장 확인 범위로 구분합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/47239796300) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.4.6-rebuild2.md)
