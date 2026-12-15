# Ned 0.6.1

장기 코딩·코드 리뷰·회귀 검증 과정에서 드러난 **자기 참조 검증, 원전 미개봉 추론, 프로젝트 관례 이탈, 한글 인코딩 손상, 조건부 보고·집계 오류, Serena 워커 재기동 지연**을 하네스 구조 전반에서 개선한 Windows x64 순수 로컬 AI 하네스 릴리스입니다.

- **독립 반증 검증자(`verifier`)와 핵심 엔지니어링 불변식**: 부모 대화·개인 기억을 배제한 읽기 전용 검증자(`spawn_subagent(role="verifier")`, `subagents.roles.verifier` 모델 지정 지원)를 추가하고, 시스템 프롬프트(4,500B 미만 유지)에 스펙 기반 독립 게이트·원전 `파일:줄` 개봉·기존 관례 계승·전제/집계 대조 4원칙을 내장했습니다.
- **프로젝트 규약 자동 주입과 정적 불변식 검사(`.ned/invariants.yml`)**: `.ned/conventions.md`·`docs/conventions.md`·사용자 작성 `AGENTS.md`를 `--no-memory` 워커 세션에서도 자동 주입합니다. `code_audit(categories=["invariants"])`에 내장 규칙 3종(`CPP-LOCK-IO`, `GATE-AGGREGATE-BOOL`, `TEXT-REPLACEMENT-CHAR`)과 `.ned/invariants.{yml,yaml,json}` 사용자 불변식 규칙을 추가하고, 파일 편집 직후 자동 점검을 수행합니다.
- **스택 기반 도구·스킬 라우팅 및 기본 스킬 53종**: 프로젝트 스택 프로파일(`.sln`, `.csv`, `.py`, 웹 프론트엔드, `conductor/`)에 따라 `inspect_build`/`build_project`·`data_query`·`knowledge_*`를 자동 공개하고 워커 세션의 불필요한 자동 Conductor 주입을 억제합니다. 신규 로컬 스킬 3종(`spec-grounded-verification`, `primary-source-investigation`, `cpp-systems-invariants`)을 추가하고 `inherit-legacy-style`·`code-review`를 보강해 기본 스킬 53종 체제로 정비했습니다.
- **UTF-8·한글 인코딩 보호 및 오류 태그 구분**: 수정본의 신규 `U+FFFD` 유입 차단, `read_file`의 CP949/EUC-KR 읽기 전용 디코딩 배너, PowerShell 기본 UTF-8 인코딩 프리앰블을 적용했고 `[NED_ENGINE_ERROR]`와 `[NED_APPROVAL_DENIED]` 오류 접두사를 명확히 분리했습니다.
- **`semantic_symbols` 세션 워커 캐시**: Serena + clangd 워커를 세션 단위로 재사용(최대 2개 프로젝트, 유휴 5분 TTL)하고 소스 편집 시 증분 동기화·빌드 설정 변경 시 전체 갱신하도록 개선했습니다.

전달받은 설치 EXE와 `agent-config.json`을 같은 폴더에 두고 EXE를 실행합니다. 업데이트하려면 시스템 트레이의 Ned와 실행 중인 Ned CLI·ACP 세션(`ned host stop`)을 모두 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1/docs/changes-0.6.1.md) · [CLI·Orca 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1/docs/cli-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.6.1/docs/offline-setup.md)
