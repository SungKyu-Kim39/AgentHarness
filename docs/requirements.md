# Ned가 해결하려는 문제와 제품 요구사항

Ned는 개발 도구를 직접 설치·연결하기 어려운 사용자도 사내 AI로 코드와 문서를 다룰 수 있도록 만든 통합 환경입니다. 현재 제품 이름은 **Ned**이며, OpenCode Desktop을 사용하던 L-Vibe 0.2.x의 변경 이력은 과거 검증 문서에 남겼습니다.

## 설치와 화면

배포는 ASCII 이름의 TGZ를 반입해 EXE를 설치하고 중앙 JSON을 설정한 뒤 실행하는 순서입니다. 대상은 일반 사용자 계정의 Windows x64입니다. 실행기·설치기·트레이에는 검은 배경의 흰색 굵은 Ned 아이콘을 사용합니다.

코드 편집은 사용자가 선택한 개인 순정 Zed, Orca, VS Code 또는 터미널에서 하고, Ned는 전용 OpenCode 엔진·네이티브 CLI(`ned` / `ned run`)·외부 ACP 서버(`ned acp`)와 트레이 호스트로 동작합니다. 개인 Zed 설정을 읽어 복제하지 않으며 엔진을 중복 실행하지 않습니다. 수동 저장은 승인 없이 할 수 있고 외부 Zed ACP 연결 시 AI 쓰기 전에는 미저장 버퍼와 디스크 변경을 확인합니다.

## 모델과 도구

OpenCode provider 형식의 중앙 JSON으로 여러 LLM을 등록·선택하며, 요약 압축(`compaction.model`), 서브에이전트 역할(`subagents.roles`), OpenViking VLM(`openViking.vlm`)에 별도 모델을 지정할 수 있습니다. 임베딩은 한 개를 지정하며 서버 모델 ID와 모델별 한도·thinking 변형을 정확히 전달합니다. 키는 `safeStorage`로 암호화합니다. 사내 서버 대기열을 고려해 모델 응답에 기본 경과 시간 제한을 두지 않고, 알림 영역의 플로팅 상태 관제 바(HUD)로 컨텍스트 점유율·모델 대기 경과·Subagent·수정 파일·Hook·지식 상태와 `ACP`/`CLI` 세션 구분을 상시 확인할 수 있습니다. 0.6.0부터는 내장 Zed 편집기를 제거한 순수 로컬 AI 하네스(트레이 상주 호스트 + `ned` CLI + `ned acp`)로 동작하며, Windows 터미널·개인 순정 Zed·Orca 멀티 에이전트 오케스트레이터에서 세션별 권한 오버라이드(`--permission`)·`--read-only`·`--no-subagents`·`--no-memory`·`--non-interactive`와 백그라운드 호스트(`Ned.exe --ned-background`)를 지원합니다.

Aegis·Conductor(기본 Aegis, Conductor 초기화 프로젝트는 Conductor 우선, EGM은 명시적 호출 전용), 기본 스킬 53개, 읽기 전용 독립 반증 검증자(`verifier`), 프로젝트 규약 자동 주입(`.ned/conventions.md`·`docs/conventions.md`·`AGENTS.md`), 정적 불변식 검사(`code_audit(categories=["invariants"])`·`.ned/invariants.yml`), Serena·clangd(세션 워커 캐시), OpenViking, Graphify, REA, Workspace Tools(AST·Bandit·Mermaid)와 개발 MCP 4종(Serena, Git, Playwright, DuckDB Local)을 고정 오프라인 구성으로 제공합니다. 사내 Office·한글(HWP)·PDF 문서는 DRM 보호 환경이므로 내장 문서 읽기·쓰기 도구는 제외하고 사내 전용 사용자 MCP(`/mcp-<id>`)를 통해 연동합니다. 사내 PyPI 미러 라우팅이 있는 환경에서는 승인된 프로젝트 `.venv` 패키지 설치와 오프라인 패키지 API 역추적, 로컬 데이터 앱 프리뷰도 지원합니다. 필요한 지침만 읽고 도구를 고를 때마다 동의를 묻지 않습니다.

VS2017/2019/2022가 있으면 MSBuild와 솔루션 구성을 조사합니다. 실행 파일·인자·작업 폴더·환경·대상을 고정해 승인 후 다시 확인합니다. MSBuild 도구는 SDK 자동 설치와 retarget을 수행하지 않고 고정 인자로 실행합니다. 별도 CMD·PowerShell 도구는 승인 요청·프로젝트 파일 자동 승인 모드에서 매번 확인하고, 전체 권한 모드에서는 일반 개발·빌드·테스트 명령을 자동 승인하며 명백히 치명적이거나 외부 전송을 수반하는 명령만 최소 가드로 확인합니다. Windows Job Object가 명령의 자식을 관리하며 지연 종료 시 자동 복구합니다.

## 권한과 지식

승인한 프로젝트의 읽기·검색은 자동 처리합니다. AI 수정·외부 로컬 파일 읽기·셸 명령·빌드·지식 저장·데스크톱·`.venv` 패키지 설치·다이어그램 쓰기·API 계약 검증은 호스트 권한 정책을 따릅니다. 프로젝트 `.ned/hooks.json` Post-Edit 자동 검증 훅은 파일 해시(SHA-256)를 기준으로 최초 실행 또는 변경 시 전체 권한 모드에서도 항상 명시적 사용자 승인을 거친 뒤 실행합니다. 사용자는 승인 요청·프로젝트 파일 자동 승인·전체 권한을 선택하고 업데이트 후에도 유지할 수 있습니다. 승인 팝업은 활성 모니터 최상단 소유자 창을 통해 표시합니다. 승인창에서 받은 임시 요청·대화·프로젝트 허용은 해당 범위와 중지·재시작 조건에 맞게 해제합니다. 제품 방향을 결정하는 질문은 권한 설정과 구분합니다.

OpenViking은 호스트와 함께 실행·종료합니다. 기본 스킬은 설치 리소스에서 읽습니다. Ned Agent에서 권한 정책에 따라 프로젝트 지식 또는 개인 공통 지식을 저장하고 검색합니다. 기존 개인 자료는 보존합니다. OpenViking이 활성화되면 Ned Agent 주 대화는 `openViking.memory` 설정(기본 켜짐, 턴·세션 단위 opt-out 및 시크릿 마스킹 적용)에 따라 개인 기억으로 자동 추출·회상하며, 공용 저장소 자동 연결은 사용하지 않습니다.

## 배포와 검증

사용자 PC에서 외부 인터넷 패키지 설치, 자동 업데이트, 텔레메트리, 원격 스킬과 첫 LSP 다운로드를 요구하지 않습니다. 실제 외부 통신 차단은 설정 검토와 별도로 DNS·TCP를 관찰해 확인합니다.

설치·데이터 경로는 Ned 전용으로 사용합니다. L-Vibe 원본을 남겨 이관하고 기존 Ned 설정·자료는 덮어쓰지 않습니다. 0.5.0 이하에서 0.6.x로 업데이트할 때는 제거된 내장 Zed(`resources/zed/`)를 자동 정리하며 자체 코드와 번들별 라이선스를 구분해 고지합니다.

검증 결과는 환경별로 기록합니다. 합성 모델·Linux 연동·설치 파일 생성, Windows Server 검사와 사용자 PC의 실제 Windows·사내 LLM 모델·SDK·네트워크 검증을 합산해 완료로 판단하지 않습니다. [아키텍처](ned-architecture.md), [CLI · Zed · Orca 안내](cli-guide.md), [자연어 자동 도구 연결 가이드](ned-auto-routing-guide.md), [0.6.1 검증 결과](validation-0.6.1.md), [Windows 확인 항목](windows-acceptance.md)에 구현과 남은 검사를 정리했습니다.
