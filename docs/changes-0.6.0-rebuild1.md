# Ned 0.6.0 rebuild 1 변경 사항

Ned `0.6.0 rebuild 1`은 같은 사내 LLM 모델에서 코드 결함 분석·보고서 작성·수정 품질을 끌어올리기 위한 **하네스 코어 도구·컨텍스트 최적화**와, 장기 자율 작업(100단계 이상 도구 호출) 후반에 실행·편집 도구가 `"엔진 요청을 확인할 수 없습니다."`로 영구 막히던 **OpenCode 2.4.4 페이지네이션 결함 수정**을 함께 담은 유지보수 리빌드입니다.

## 주요 변경 사항

### 1. 장기 세션에서 실행·편집 도구 영구 실패(`"엔진 요청을 확인할 수 없습니다."`) 수정
- **원인**:
  - OpenCode `2.4.4`의 `GET /api/session/:id/message` 엔드포인트는 `cursor`와 `order` 쿼리 파라미터를 동시에 전달하면 `HTTP 400 InvalidCursorError("Cursor cannot be combined with order")`를 반환합니다.
  - 기존 `NativeRuntime.sessionRequest()`는 1페이지(`?limit=100&order=desc`)에서 최근 `user` 메시지를 찾지 못하면 2페이지에 `?limit=100&order=desc&cursor=...`를 보냈습니다. 라운드 5처럼 한 사용자 요청 아래 어시스턴트·도구 메시지가 100건을 넘기면 매 호출마다 2페이지에서 HTTP 400이 발생해 `run_terminal`, `propose_edit`, `patch_file`, `ast_search(apply=true)`, `git_stage`, `git_commit`, `run_python`, `spawn_subagent`, `user_mcp_call` 등 `sessionRequest()`를 거치는 실행·편집 계열 도구가 전부 차단된 반면, `read_file`·`question`만 정상 동작했습니다.
  - 같은 `cursor + order` 조합 결함이 OpenViking 세션 기억 동기화(`fetchAllSessionMessages()`)와 이어쓰기 앵커 복구(`previousSessionAnchor()`)에도 남아 있었습니다.
- **수정**:
  - `sessionRequest()`가 OpenCode 서버 측 필터 `?type=user&limit=1&order=desc`를 1차 O(1) 조회로 사용해 도구 단계가 수백·수천 회 쌓여도 단일 경량 쿼리로 최신 사용자 요청 ID를 즉시 확인합니다.
  - 구형·모의 서버 폴백 페이지네이션(최대 20페이지)과 `fetchAllSessionMessages()`에서도 `cursor`가 있을 때는 `order`를 절대 함께 보내지 않도록 수정했고, `previousSessionAnchor()`에도 `type=user` 필터를 적용했습니다.

### 2. 기본 코딩 도구 4종 고도화 및 터미널 출력 Head+Tail 보존
- **`read_file` 고도화**: 1-인덱스 줄 번호(`1: ...`)를 기본 출력하고 `offset`·`limit`(기본 500줄, 최대 2,000줄)·`lineNumbers` 옵션을 추가했습니다. 대형 파일은 안전 크기 상한에서 절단하고 다음 구간(`offset`/`limit`)을 안내해 결함 보고서의 `파일:줄` 근거 정확도와 컨텍스트 효율을 함께 높였습니다.
- **`search_text` 고도화**: 정규식(`regex`), 하위 경로 범위(`path`), glob 필터(`glob`, 예: `*.ts`, `src/**/*.{c,cpp}`), 대소문자 무시(`caseSensitive`), 전후 문맥 줄(`contextLines`, 0~10), 결과 상한(`maxResults`, 최대 500)을 지원합니다.
- **`list_files` 고도화**: 하위 경로(`path`), glob 패턴(`pattern`), 출력 상한(`limit`, 기본 500, 최대 4,000)을 지원해 대형 저장소에서 매번 파일 전체 목록을 쏟지 않도록 개선했습니다.
- **`patch_file` 유연 매칭 및 `propose_edit` 응답 경량화**: `applyTextEdits()`에 기존 완전 일치·CRLF 정규화 외에 후행 공백 허용 매칭과 균일 들여쓰기 보정 매칭(자동 `newText` 재들여쓰기, 모호한 복수 일치는 계속 차단, CRLF 보존)을 추가했습니다. `propose_edit` 적용 응답에서는 `before`/`after` 파일 전문 에코를 제거해 컨텍스트 낭비를 없앴습니다.
- **터미널 출력 Head+Tail 보존**: `TerminalJobs`가 16,000자(앞 6,000자 초기 오류 + 뒤 10,000자 최종 요약)를 보존하도록 변경해 긴 빌드·테스트 로그의 첫 번째 원인 오류가 잘리지 않도록 했습니다.

### 3. 도구 점진적 공개(Progressive Disclosure), 시스템 프롬프트 경량화 및 KV Prefix Cache 안정화
- **노출 도구 슬림화 (47개 → 20개)**: 일반 코딩·디버깅 턴에는 파일·검색·편집·AST/감사·심볼·터미널·Git·하위 에이전트·스킬 등 핵심 20개 도구(약 11.5 KB)만 노출합니다. OpenViking CRUD, Python/Conda/Venv/Preview, VS MSBuild, Graphify, DuckDB, Playwright, Spec Workflow, Checkpoint, Methodology, 외부 로컬 읽기 도구는 관련 요청이나 프로젝트 컨텍스트(예: Conductor 초기화)가 있을 때 해당 도구와 짧은 사용 규칙을 함께 공개합니다.
- **시스템 프롬프트 다이어트 (9.2 KB → 3.9 KB)**: 비노출 특수 도구 설명을 온디맨드 가이드로 분리하고, 실제 코드 확인·근거 인용·부분 패치·수정 후 검증 중심의 간결한 엔지니어링 지침으로 재정비했습니다. 일반 턴마다 Aegis 방법론 호출을 강권하던 주입도 Conductor 프로젝트이거나 방법론을 명시 요청할 때만 동작하도록 조정했습니다.
- **턴 단위 Prefix Cache 고정**: `ModelGateway`가 같은 사용자 턴의 연속 도구 호출 단계(step 1..N) 동안 `messages[0]`과 노출 도구 목록을 바이트 단위로 동일하게 고정하고, OpenViking 기억 회상 캐시 TTL을 1분에서 10분으로 늘려 사내 추론 서버(vLLM/SGLang 등)의 KV Prefix Cache 적중률을 높였습니다.

## 업그레이드 및 보존
- `0.6.0` 또는 `0.5.0` 계열에서 제자리 업데이트할 때 암호화 모델 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록, 설치 폴더 내 개인 파일이 모두 보존됩니다.
- 업데이트 전 시스템 트레이의 Ned와 열려 있는 Ned CLI·ACP 세션(`ned host stop`)을 모두 종료한 뒤 설치 EXE를 실행하세요.
