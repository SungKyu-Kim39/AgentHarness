# Ned 0.6.0 rebuild1

같은 사내 LLM 모델에서 코드 결함 분석·보고서 작성·수정 품질을 높이기 위한 **핵심 코딩 도구 고도화·도구 슬림화·시스템 프롬프트 경량화·턴 단위 Prefix Cache 안정화**와, 장기 자율 작업(100단계 이상)에서 실행·편집 도구가 `"엔진 요청을 확인할 수 없습니다."`로 영구 막히던 **OpenCode `2.4.4` 페이지네이션 결함 수정**을 반영한 Windows x64 순수 로컬 AI 하네스 유지보수 리빌드입니다.

- **장기 세션 실행·편집 도구 영구 실패 수정**: OpenCode `2.4.4`의 `cursor` + `order` 동시 전달 HTTP 400(`InvalidCursorError`) 제약을 해소했습니다. `sessionRequest()`가 `?type=user&limit=1&order=desc`로 최신 사용자 요청을 O(1) 단건 조회하고, 폴백 페이지네이션과 `fetchAllSessionMessages()`에서도 `cursor`와 `order`를 함께 보내지 않도록 수정해 100단계 이상 장기 작업 후반에도 `run_terminal`·`patch_file`·`propose_edit`·`ast_search(apply=true)`·Git 도구가 정상 동작합니다.
- **기본 코딩 도구 4종 고도화 및 터미널 Head+Tail 보존**:
  - `read_file`: 1-인덱스 줄 번호 출력, `offset`/`limit` 부분 읽기, 대형 파일 안전 절단·페이지네이션 안내.
  - `search_text`: 정규식(`regex`), 하위 경로(`path`), glob 필터(`glob`), 대소문자 무시(`caseSensitive`), 전후 문맥 줄(`contextLines`), 결과 상한(`maxResults`).
  - `list_files`: 하위 경로(`path`), glob 패턴(`pattern`), 출력 상한(`limit`).
  - `patch_file` / `propose_edit`: 후행 공백·균일 들여쓰기 보정 매칭(모호 일치 차단·CRLF 보존)과 `propose_edit` 응답의 `before`/`after` 전문 에코 제거.
  - `run_terminal`: 출력 16,000자(앞 6,000자 초기 오류 + 뒤 10,000자 최종 요약) 보존.
- **도구 슬림화·시스템 프롬프트 경량화·KV Prefix Cache 안정화**:
  - 일반 코딩·디버깅 턴의 노출 도구를 47개(22.5 KB)에서 핵심 20개(11.5 KB)로 줄이고, 특수 도구(OpenViking CRUD·Python/Venv·MSBuild·Graphify·DuckDB·Playwright·Spec·Checkpoint·Methodology·외부 읽기)는 관련 요청이나 프로젝트 컨텍스트 시에만 도구와 사용 규칙을 함께 공개합니다.
  - 시스템 프롬프트를 9.2 KB에서 3.9 KB로 압축하고 일상 턴의 Aegis 자동 권유를 제거했으며, 동일 사용자 턴 내 연속 도구 호출 단계에서 `messages[0]`과 도구 목록을 바이트 단위로 고정해 사내 추론 서버의 Prefix Cache 적중률을 높였습니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 시스템 트레이의 Ned와 실행 중인 Ned CLI·ACP 세션(`ned host stop`)을 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.0-rebuild1/docs/changes-0.6.0-rebuild1.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.0-rebuild1/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.0-rebuild1/docs/offline-setup.md)

설치 파일 61,131개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.6.0 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 105건이 통과했습니다. 사용자 PC의 Windows 10·11 GUI와 실제 사내 LLM 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/49436194735) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.6.0-rebuild1.md)
