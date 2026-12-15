# Ned 0.6.1 변경 사항

Ned `0.6.1`은 실제 장기 코딩·리뷰·회귀 검증 워크플로에서 드러난 다섯 가지 약점(자기 참조 회귀 게이트, 원전 개봉 없는 주석 재해석, 누적 프로젝트 관례 이탈·한글 인코딩 손상, 조건부 실험 결과 일반화·집계 불일치, 리뷰 시 실행 검증 회피 및 오류 구분 모호성)을 하네스·도구·검증자·스킬·MCP 전반에 걸쳐 보완한 릴리스입니다.

## 주요 변경 사항

### 1. 독립 반증 검증자(`verifier`)와 핵심 엔지니어링 불변식 내장
- **읽기 전용 독립 검증자(`spawn_subagent(role="verifier")`, `ned-verifier`)**: 부모 대화의 추론과 개인 기억을 배제한 깨끗한 컨텍스트(`NED_VERIFIER_V1`)에서 원전 파일·diff·테스트/게이트 코드를 직접 열어 반증 검증을 수행합니다. 파일 수정·터미널 실행·`.env` 비밀 파일 읽기를 호스트 경계에서 차단하고, `subagents.roles.verifier`로 별도 검증 전용 모델을 지정할 수 있습니다.
- **시스템 프롬프트 핵심 불변식 4원칙**: `agentSystem` 크기 상한(`4,500B` 미만)을 유지하면서 다음 네 원칙을 명시했습니다.
  1. 회귀 테스트·게이트 기대치는 자기 구현 출력이 아닌 스펙·원전·독립 계산에서 유도하고, 실경로(wiring) 재판독과 케이스별 개별 단언을 사용합니다.
  2. 의미론(초기값·모드·UTF-8/바이트 절단·거부 규칙) 결정 시 주석 재해석을 금지하고 테스터·구현·ICD/CSV 원전의 `파일:줄`을 직접 확인합니다. 문서 수정만 권고하기 전에 UI→서버 실행 경로를 추적합니다.
  3. 신규 스레드·테이블·모듈 작성 전 인접 관례(락 보유 중 블로킹 I/O 금지, 기존 X-macro/테이블 관례)를 먼저 조사합니다.
  4. 실험 조건(`.ini`·플래그) 전제를 보고에 명시하고, 발견 목록과 요약 집계 숫자를 교차 대조하며, 코드 리뷰 중에도 빌드·`--selftest`를 직접 실행합니다.

### 2. 프로젝트 규약 자동 주입과 정적 불변식 검사(`.ned/invariants.yml`)
- **프로젝트 규약 자동 주입(`projectConventionsContext`)**: 프로젝트의 `.ned/conventions.md`, `docs/conventions.md` 및 사용자 작성 `AGENTS.md`(관리용 한글 블록 제외, 심볼릭 링크 차단, 최대 1,800B 안전 절단)를 매 턴 자동 주입합니다. 개인 세션 기억과 분리되어 `--no-memory` CLI/Orca 워커 세션에서도 누적 프로젝트 원칙이 유지됩니다.
- **`code_audit(categories=["invariants"])` 및 수정 후 자동 불변식 점검**:
  - 내장 불변식 규칙 3종을 추가했습니다: `CPP-LOCK-IO`(C/C++ `lock_guard`/`unique_lock` 스코프 내 `printf`/`fprintf`/`std::cout` 등 블로킹 I/O 탐지), `GATE-AGGREGATE-BOOL`(테스트·게이트 파일의 단일 bool 누적 집계 플래그 탐지), `TEXT-REPLACEMENT-CHAR`(`U+FFFD` 치환 문자 유입 탐지).
  - 프로젝트별 선언형 불변식 파일 `.ned/invariants.{yml,yaml,json}`(최대 64 KiB, 32규칙, `regex` 또는 `ast-grep-py` `pattern`)을 지원하며, `patch_file`·`propose_edit` 적용 직후 읽기 전용 불변식 검사를 수행해 위반 시 결과를 함께 안내합니다.

### 3. 프로젝트 스택 기반 도구 공개·스킬 라우팅 고도화 및 기본 스킬 53종
- **프로젝트 스택 자동 프로파일링(`inspectProjectProfile`)**: 2단계 경량 스캔(30초 캐시)으로 `.sln`/`.vcxproj`/`CMakeLists.txt`, `.csv`/`.parquet`, `.py`, 웹 프론트엔드, `conductor/`, `.ned/conventions.md` 존재 여부를 파악합니다. 요청 문구에 도구 키워드가 없어도 C++/VS 프로젝트에서는 `inspect_build`/`build_project`를, CSV/데이터 프로젝트에서는 `data_query`를, 프로젝트 지식이 있으면 `knowledge_*`를 자동 공개합니다.
- **워커 세션 자동 Conductor 억제**: Orca/CLI/ACP 워커 세션에서는 사용자가 명시 요청하지 않는 한 `read_methodology` 자동 공개와 Conductor 문구 주입을 억제해 불필요한 `tracks.md` 편집 위험을 줄입니다.
- **기본 스킬 53종(신규 3종 추가 + 기존 2종 보강)**:
  - 신규 로컬 스킬 3종: `spec-grounded-verification`(스펙 기반 독립 게이트·실경로 재판독·전제/집계 대조), `primary-source-investigation`(원전 `파일:줄` 개봉·UI→서버 실행 추적), `cpp-systems-invariants`(C/C++ 락-I/O 금지·X-macro 테이블 계승·UTF-8 경계·`--selftest`).
  - 기존 리뷰 스킬 보강: `inherit-legacy-style`(신규 모듈 전 락/테이블 관례 우선 조사), `code-review`(리뷰 중 빌드·`--selftest` 실행, 문서 권고 전 실행 경로 추적, 집계 교차 검증).
  - 자동 라우팅 상한을 최대 2개로 정교화하고, C++/Python 비-웹 프로젝트에서 웹 전용 스킬(`webapp-testing`, `frontend-design`, `unslop`, `ui-accessibility`, `astryx`) 오탐 주입과 `test-driven-development` 자동 주입을 억제했습니다.

### 4. UTF-8·한글 인코딩 보호 및 오류 태그 구분
- **신규 `U+FFFD` 유입 차단**: `ProjectFiles.propose()`와 `proposePatch()`가 수정본에 치환 문자(`U+FFFD`)가 새로 유입되면 쓰기를 차단해 한글·문자열 깨짐을 방지합니다. 기존 비-UTF-8 파일 쓰기 차단 규칙은 그대로 유지합니다.
- **CP949/EUC-KR 읽기 전용 디코딩 안내**: `read_file`이 CP949/EUC-KR 레거시 소스(한글 주석 포함)를 깨짐 없이 읽기 전용 디코딩하고 상단에 명시적 인코딩 배너를 표시합니다.
- **PowerShell 기본 UTF-8 인코딩**: `TerminalJobs` PowerShell 실행 프리앰블에 `$PSDefaultParameterValues['*:Encoding'] = 'utf8'`을 추가해 리다이렉션·파이프라인 기반 한글 손상을 예방합니다.
- **엔진 장애 vs 승인 거부 오류 태그 분리**: 호스트 엔진 HTTP/통신 실패에는 `[NED_ENGINE_ERROR]`, 사용자 승인 거부에는 `[NED_APPROVAL_DENIED]` 접두사를 부여해 워커와 사용자가 장애 원인을 즉시 구분할 수 있습니다.

### 5. `semantic_symbols`(Serena + clangd) 세션 단위 워커 캐시
- `McpExtensions`가 프로젝트별 Serena + clangd 워커와 스냅샷을 세션 단위로 유지(최대 2개 프로젝트, 유휴 5분 TTL)해 연속 호출(`overview` → `definition` → `references`) 시 매번 전체 프로젝트를 재복사·재초기화하던 지연을 줄였습니다.
- `patch_file`·`propose_edit`·`delete_file`·`ast_search(apply=true)` 호출 시 `notifyProjectEdited()`로 변경 파일만 증분 동기화하고, `compile_commands.json`·`CMakeLists.txt`·`.vcxproj`/`.sln` 변경 시에만 전체 스냅샷을 갱신합니다. 취소·오류·종료 시 캐시 워커와 임시 폴더를 즉시 회수합니다.

## 업그레이드 및 보존
- `0.6.0-rebuild1`, `0.6.0` 또는 `0.5.0` 계열에서 제자리 업데이트할 때 암호화 모델 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록, 설치 폴더 내 개인 파일이 모두 보존됩니다.
- 업데이트 전 시스템 트레이의 Ned와 열려 있는 Ned CLI·ACP 세션(`ned host stop`)을 모두 종료한 뒤 설치 EXE를 실행하세요.
