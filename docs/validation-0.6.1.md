# Ned 0.6.1 검증

Ned `0.6.1`은 자기 참조 회귀 게이트, 원전 미개봉 추론, 누적 프로젝트 관례 이탈·한글 인코딩 손상, 조건부 결과 일반화·집계 불일치, 리뷰 시 실행 검증 회피 및 Serena 워커 재기동 지연을 하네스·도구·검증자·스킬·MCP 전반에서 보완한 릴리스입니다.

Linux 환경에서 문서 정합성 검사(`node scripts/verify-current-docs.mjs`), TypeScript 타입 검사(`npm run typecheck`), 호스트·CLI 번들 스모크(`main.cjs`·`cli.cjs`), 기본 스킬 53종 무결성 검증(`npm run skills:verify`), `git diff --check`, 전체 테스트 스위트(`npm test`, 349건 중 307건 통과, Windows/미설치 바이너리 의존 42건 제외, 실패 0건)를 통과했습니다. 신규 회귀 테스트(`tests/ned-061-harness.test.ts`, 7건 통과)에서는 프로젝트 스택 프로파일(`inspectProjectProfile`) 기반 도구 자동 공개(`.sln`→VS 빌드, `.csv`→DuckDB, 프로젝트 지식→OpenViking) 및 워커 세션 자동 Conductor 억제, 신규 3종 스킬 라우팅·비-웹 프로젝트 웹 스킬 억제·최대 2개 상한, 시스템 프롬프트 4,500B 미만 유지 및 4대 엔지니어링 불변식 포함, 읽기 전용 독립 반증 검증자(`ned-verifier`)의 쓰기/터미널/비밀 파일 차단 및 `subagents.roles.verifier` 모델 검증, `projectConventionsContext()`의 `.ned/conventions.md`·사용자 `AGENTS.md` 주입(관리 블록 제외·심볼릭 링크 차단·UTF-8 안전 절단), `ProjectFiles` 신규 `U+FFFD` 유입 차단과 `read_file` CP949/EUC-KR 읽기 전용 디코딩 배너, `[NED_ENGINE_ERROR]` vs `[NED_APPROVAL_DENIED]` 오류 접두사 분리, `AstAuditTools` 내장 불변식(`CPP-LOCK-IO` 락 안/밖 구분·`GATE-AGGREGATE-BOOL`·`TEXT-REPLACEMENT-CHAR`) 및 `.ned/invariants.yml` 수정 후 자동 점검, `McpExtensions` Serena 세션 워커 캐시 재사용·증분 동기화·빌드 설정 변경 시 전체 갱신을 검증했습니다.

Windows Server 2022 오프라인 설치·업데이트(`0.6.0-rebuild1` → `0.6.1`) 및 설치본 테스트 결과는 아래 CI 게시 단계에서 자동 기록됩니다. 사용자 PC의 Windows 10·11 실제 데스크톱 GUI, 표준 Zed(`agent_servers`)·Orca 실사용 및 실제 사내 LLM 서버에서의 장시간 코딩·리뷰 품질 비교는 현장 수용 확인 범위로 구분합니다.

## 설치 파일과 Windows 결과

제품 소스는 `7e8af5771e5ee432befb5f6edfd392a951f9b728`입니다. Windows Server에 최종 EXE를 새로 설치해 112건 중 112건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.6.0-rebuild1에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1396682915 bytes, SHA-256 `2e801d546a00de272ea1cf51c0ead1086df3c19b41554ad5bb31cab43458f398`입니다. 준비본과 추출본의 61142개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.6.1-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.6.1-installer-audit.json) · [반입 TGZ](../downloads/README.md)
