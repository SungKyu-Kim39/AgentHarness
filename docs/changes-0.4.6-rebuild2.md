# Ned 0.4.6 rebuild2 변경 사항

0.4.6 rebuild2는 0.4.6 rebuild1의 엔진·호스트·Zed 1.31.0 런타임과 안전 경계를 그대로 유지하면서, 설치본 안의 트레이 메뉴(**사용 안내 → Ned 통합 사용 가이드** 등)에 패킹되는 사용자 설명서를 실제 0.4.6 배포 구성과 사내 배포 절차에 맞게 전면 최신화한 재패키징 배포판입니다.

## 주요 변경 내용

### 1. 사용자 통합 안내서 50종 스킬·4종 개발 MCP 완전 동기화
- [상세 사용 안내서](ned-user-guide.md) 7장의 기본 스킬 상세 사전에서 0.4.5 때 제거된 28개 스킬 설명을 삭제하고, [기본 스킬 manifest](../vendor/skills/manifest.json) 기준 **50종만 `01`~`50`번**으로 재정비했습니다. 모든 항목에 `#skill-<id>` 앵커를 맞추고 빠른 찾기 표와 8장 업무 예시·FAQ의 삭제된 스킬 언급도 정리했습니다.
- 비교표·용어·5장 개발 도구에서 구버전 `기본 스킬 79종`, `개발 MCP 6종`, 제거된 `MarkItDown MCP`·`Chrome DevTools MCP` 설명을 제거하고 현재 **기본 스킬 50종 + 개발 MCP 4종(Serena·Git·Playwright·DuckDB Local)** 및 사내 사용자 MCP(`/mcp-<명령 ID>`) 기준으로 갱신했습니다.
- [기본 스킬 50종 안내](bundled-skills.md)의 OpenViking 버전(`0.5.7`)과 변경 기록 링크, [Windows·사내망 배포 확인 목록](windows-acceptance.md)의 기본 스킬 수(`50개`)와 확인 순서를 `0.4.6` 기준으로 갱신했습니다.

### 2. 사용자 문구 통일 및 설치 절차 단순화
- 전체 사용자 안내 문서와 런타임 메시지([mcp-extensions.ts](../src/main/mcp-extensions.ts))에서 **`직원` → `사용자`**, 일반 모델 지칭 **`Qwen 모델` / `사내 Qwen` → `사내 LLM 모델`**로 통일했습니다. (실제 JSON 설정 키 이름인 `disableQwenThinking`과 `/qwen/i` 판별 동작의 기술 설명은 유지했습니다.)
- 관리자 전용 절차인 **반입 TGZ 압축 해제 단계**를 사용자 설치 안내([offline-setup.md](offline-setup.md), [ned-introduction.md](ned-introduction.md), [ned-auto-routing-guide.md](ned-auto-routing-guide.md), [ned-vs-zed.md](ned-vs-zed.md), [configuration-recovery.md](configuration-recovery.md), [extension-guide.md](extension-guide.md), [astryx.md](astryx.md), [README.md](../README.md))에서 제거하고, 실제 사용자가 전달받는 **설치 EXE 1개 + 설정 JSON(`agent-config.json`) 1개** 기준 절차로 단순화했습니다.

### 3. 문서-카탈로그 정합성 자동 검증 강화
- [verify-current-docs.mjs](../scripts/verify-current-docs.mjs)가 단순 문자열 검사를 넘어 [ned-user-guide.md](ned-user-guide.md)와 [bundled-skills.md](bundled-skills.md)의 스킬 ID·번호·앵커가 [manifest.json](../vendor/skills/manifest.json)과 1:1 일치하는지, 구버전 스킬 개수(`74`/`78`/`79`)와 제거된 MCP 문자열이 남아 있지 않은지 검증하도록 보강했습니다.
- [publish-ned-release.mjs](../scripts/publish-ned-release.mjs)의 `0.4.6` 리빌드 필수 엔진 통합 테스트 및 0-skip 게이트를 모든 `0.4.6-rebuildN` 버전에 공통 적용했습니다.

## 이전 버전에서 업데이트할 때
- 0.4.6 rebuild1(또는 이전 버전)에서 제자리 업데이트할 때 기존 모델 설정, 권한 모드, 대화 이력, OpenViking 지식·기억, 사용자 글로벌 스킬, Zed UI 설정을 그대로 유지합니다.
- 기존 `v0.4.6` 및 `v0.4.6-rebuild1` 태그와 배포물은 변경하지 않고 유지합니다.
