# Ned 기본 스킬 53종

기본 스킬은 폐쇄망에 반입한 핵심 로컬 지침입니다. Ned Agent가 작업과 문맥에 맞춰 읽으며, 문서 자체가 실행 권한이나 외부 설치 권한을 부여하지 않습니다.

방법론 우선순위는 다음과 같습니다.
- 기본 방법론은 **Aegis**입니다.
- 프로젝트에 `conductor/index.md` 또는 `conductor/tracks.md`가 초기화되어 있으면 Aegis를 사용하지 않고 **Conductor**를 기본 방법론으로 사용합니다.
- **EGM(`egm-*` 7종)**은 자동 라우팅하지 않으며 사용자가 명시적으로 호출한 경우에만 사용합니다.

빌드 때 OpenViking 0.5.7용 준비 자료를 만들고 실행 시 변경분만 확인합니다. 이전 등록 개수와 이번 확인·재사용·신규·갱신은 별개입니다. 사용자 수정본과 추가 파일은 보존합니다. 지식 서비스는 대화 시작을 막지 않습니다. 로컬 준비와 검색 벡터 완료를 같은 상태로 표시하지 않습니다.

전체 요청 예시는 [상세 사용 안내서](ned-user-guide.md#skill-catalog), 설계·검토 절차는 [EGM](egm.md), 버전 동작은 [변경 사항](changes-0.6.1.md)에서 확인합니다.

| ID | 용도 |
| --- | --- |
| agent-desktop | 승인한 창의 접근성 트리·qualified ref·의미 기반 동작·결과 확인 |
| agent-desktop-windows | Windows UIA 지원 범위·권한·대화형 세션·안전한 재관찰 |
| writing-plans | 여러 파일 변경을 검증 가능한 단계로 나누기 |
| test-driven-development | 실패 재현·회귀 테스트·최소 구현 |
| verification-before-completion | 실제 실행 근거와 미실행 검증 구별 |
| skill-creator | 팀의 반복 개발 절차를 프로젝트 스킬로 제안 |
| security-best-practices | 언어·프레임워크에 맞는 보안 점검 |
| security-threat-model | 신뢰 경계·데이터 흐름·공격 경로 검토 |
| frontend-design | 목적에 맞는 UI·레이아웃·상호작용 설계 |
| webapp-testing | 사용자 흐름·브라우저 검증 계획과 테스트 코드 |
| mcp-builder | 작은 도구 인터페이스와 검증 가능한 서버 구현 |
| developer-documents | 요구사항·설계·운영·검증 문서의 구조화 |
| ui-accessibility | 키보드·포커스·상태·반응형 동작 검토 |
| react-best-practices | 렌더링·데이터 흐름·성능 검토 |
| postgres-best-practices | SQL·인덱스·트랜잭션·권한 검토 |
| rag-search-quality | 임베딩·청킹·관련성·회귀 평가; OpenViking에 원리 적용 |
| cpp-pro | C++ 코드·자원 수명·동시성·빌드 문제; 기존 SDK·컴파일러 표준 유지 |
| cpp-testing | C++ 회귀·특성화·GoogleTest/CTest·sanitizer; 반입된 로컬 도구만 사용 |
| legacy-modernizer | 기존 동작 조사·점진 이행·플랫폼 제약·롤백 검증 |
| codebase-onboarding | 처음 여는 저장소의 진입점·구조·데이터 흐름·규칙을 실제 파일로 확인 |
| api-design | REST 경로·응답·오류·페이지 처리·호환성·멱등성 검토 |
| database-migrations | 스키마·데이터 변경의 백업·호환성·복구·검증; 변경은 승인 대상 |
| error-handling-patterns | 예외·Result·오류 코드·취소·제한된 재시도·자원 정리 |
| architecture-decision-records | 대안·선택 근거·결과·되돌리기를 기존 트랙 또는 짧은 ADR로 정리 |
| differential-review | 변경 전후의 보안 회귀·영향 범위·공격 조건·테스트 근거 검토 |
| session-handoff | 장기 작업의 사용자 결정·확인한 사실·변경·검증·미결 사항을 근거와 함께 인계 |
| explore-data | CSV·JSON·테이블 결과의 단위·키·결측·중복·분포·품질 조사 |
| validate-data | 조인·분모·기간·편향·계산·시각화·결론의 근거와 재현성 검토 |
| data-visualization | 로컬 결과의 차트·축·단위·불확실성·접근성; 외부 CDN 없는 산출물 |
| statistical-analysis | 분포·이상치·가설 검정·효과 크기·신뢰 구간·표본·인과 해석의 한계 |
| inherit-legacy-style | 기존 프로젝트를 수정하면서 이름·구조·오류 처리·상태 관례를 유지하고 스타일 이탈을 줄인다. |
| change-impact | 여러 파일·플랫폼·설정·데이터·API 변경 전후에 실제 의존성과 회귀·복구 범위를 확인한다. |
| mcp-dependency-review | MCP 구성의 가변 패키지·원격 다운로드·실행 경계를 서버 실행 없이 정적으로 검토한다. |
| codebase-design | 작은 호출 계약 뒤에 복잡성을 모으고 변경·테스트·자원 소유권을 명확히 한다. |
| diagnosing-bugs | 오류·성능 저하를 정확한 증상·재현·가설별 관찰로 조사하고 최소 수정한다. |
| code-review | 변경을 요구사항 충족과 코드·안전·검증 품질의 두 관점에서 검토한다. |
| humanize-korean | 보고서·소개문·가이드의 번역투와 기계적인 표현을 의미와 장르를 보존하며 다듬는다. |
| unslop | 이미 만든 화면의 간격·색상·타이포그래피·구성·내용 밀도와 상호작용을 개선한다. |
| astryx | React 19 UI·컴포넌트·레이아웃·테마·접근성; 로컬 참조와 오프라인 시작 프로젝트 |
| egm-brainstorm | 독립 검토자와 아이디어·요구사항·대안을 검토하고 합의한 개념 문서를 만듭니다. |
| egm-draft | 요구사항을 단계별로 검토하며 구현 전 설계 문서를 작성합니다. |
| egm-resolve | 설계 리뷰 지적 사항을 사용자와 검토하고 합의한 문서 수정을 반영합니다. |
| egm-bootstrap | 기존 코드와 근거를 읽어 코드베이스 문서를 작성하거나 갱신합니다. |
| egm-review | 설계안을 독립된 읽기 전용 Goldfish Agent로 단계별 검토합니다. |
| egm-review-loop | 지정한 검토 기준과 검토자로 독립 리뷰를 실행합니다. EGM 공용 원본 자료도 제공합니다. |
| egm-drift-report | 승인한 설계 문서와 현재 코드 사이의 차이를 근거와 함께 보고합니다. |
| python-intranet-venv | 사내 PyPI 미러 라우팅으로 .venv를 구성하고 설치된 패키지의 실물 AST 시그니처와 독스트링을 오프라인 조회 |
| data-app-builder | marimo·Streamlit·Uvicorn 로컬 데이터 앱을 작성하고 루프백 프리뷰와 브라우저 점검으로 자가 검증 |
| spec-driven-dev | specs/<feature>/ 아래 spec.md·plan.md·tasks.md를 체계적으로 관리하고 완료 전 정합성 검증 |
| architecture-diagramming | 실제 코드 근거로 편집 가능한 .drawio XML 설계도와 오프라인 Mermaid SVG/PNG 이미지 생성 |
| spec-grounded-verification | 회귀 게이트·테스트 기대치 독립 유도, 실경로(wiring) 재판독, 케이스별 단언 및 조건부 전제·집계 대조 |
| primary-source-investigation | 의미론 결정 및 코드 리뷰 시 주석 재해석 금지, 테스터·구현·ICD·CSV 파일:줄 개봉 및 실행 경로 추적 |
| cpp-systems-invariants | C/C++ 락 보유 중 I/O 금지, 기존 X-macro·테이블 관례 계승, UTF-8 경계 및 --selftest 실경로 게이트 규범 |
