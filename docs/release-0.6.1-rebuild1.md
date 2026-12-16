# Ned 0.6.1 rebuild1

Orca 네이티브 채팅 등 편집기 버퍼 조회(`fs.readTextFile`)를 지원하지 않는 외부 ACP 클라이언트(`ned acp`)에서 파일 수정마다 `"Editor buffer check unavailable"` 오류가 발생하던 회귀를 수정한 Windows x64 순수 로컬 AI 하네스 유지보수 리빌드입니다.

- **외부 ACP(`ned acp`) 버퍼 검사 오차단 해소**: `ned acp`로 연결된 클라이언트가 `clientCapabilities.fs.readTextFile`을 지원하지 않으면 미저장 편집기 버퍼가 없는 비-편집기 클라이언트로 판단해 버퍼 검사를 건너뛰어 `propose_edit`·`patch_file`·`delete_file`·`ast_search(apply=true)`가 정상 동작합니다.
- **순정 Zed 미저장 버퍼 보호 유지**: `fs.readTextFile === true`를 선언한 ACP 편집기 클라이언트(순정 Zed 등)에서는 기존과 동일하게 실시간 미저장 버퍼 검사를 수행하고, 저장하지 않은 변경이 있으면 덮어쓰기를 차단합니다.
- **ACP 연결 생존 확인 및 세션 LRU 유지**: `AgentOwner.checkBuffer()`가 ACP 클라이언트 연결 생존을 확인하고, `agent.ts`가 `session/prompt`마다 활성 세션의 추적 순서를 갱신해 장시간 다중 세션 사용 시 추적 목록에서 밀려나지 않도록 보완했습니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 시스템 트레이의 Ned와 실행 중인 Ned CLI·ACP 세션(`ned host stop`)을 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1-rebuild1/docs/changes-0.6.1-rebuild1.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1-rebuild1/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1-rebuild1/docs/offline-setup.md)

설치 파일 61,145개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.6.1 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 113건이 통과했습니다. 사용자 PC의 Windows 10·11 GUI와 실제 사내 LLM 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/49686763561) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.6.1-rebuild1.md)
