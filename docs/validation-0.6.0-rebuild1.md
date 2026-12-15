# Ned 0.6.0 rebuild1 검증

Ned `0.6.0 rebuild 1`은 같은 사내 LLM 모델에서 코드 결함 분석·보고서 작성·수정 품질을 높이기 위한 하네스 코어 도구·컨텍스트 최적화와, 100단계 이상 장기 자율 작업에서 실행·편집 도구가 `"엔진 요청을 확인할 수 없습니다."`로 영구 실패하던 OpenCode `2.4.4` 페이지네이션 결함 수정을 반영한 유지보수 리빌드입니다.

Linux 환경에서 문서 정합성 검사(`node scripts/verify-current-docs.mjs`), TypeScript 타입 검사(`npm run typecheck`), 호스트·ACP·CLI 번들 빌드(`npm run build`), 기본 스킬 50종 무결성 검증(`npm run skills:verify`), `git diff --check`, 그리고 전체 테스트 스위트(`npm test`, 342건 중 302건 통과, Windows/미설치 바이너리 의존 40건 제외, 실패 0건)를 통과했습니다. 신규 회귀 테스트(`tests/ned-060-rebuild1.test.ts`)에서는 OpenCode `2.4.4`의 `cursor` + `order` 동시 전달 HTTP 400 계약을 강제하는 모의 엔진을 상대로 어시스턴트 메시지 150건 이후 `sessionRequest()` O(1) 조회·폴백 페이지네이션·`fetchAllSessionMessages()`·`previousSessionAnchor()`·`patch_file` 성공, `read_file`/`search_text`/`list_files`/`patch_file`(후행 공백·들여쓰기 보정 + CRLF 보존)/`propose_edit`(전문 에코 제거), `truncateTerminalOutput()` Head+Tail 보존, 도구 점진적 공개(47개 → 20개)와 시스템 프롬프트 경량화(9.2 KB → 3.9 KB), `ModelGateway` 턴 단위 Prefix Cache 고정을 검증했습니다.

Windows Server 2022에서 `cli-assets-build`(`49434477504`)와 `release-build`(`49434537857`)를 통해 순수 로컬 하네스 설치본을 빌드·감사했고, Windows Server 2022 오프라인 설치 검증(`offline-install`, `49436194735`, Windows 방화벽 인터넷 차단 + 로컬 합성 모델)에서 새 설치, 사용자 MCP 관리 창(Electron `45.6.0` / `app.asar` / HTTPS loopback), `0.6.0` → `0.6.0-rebuild1` 제자리 업데이트 및 사용자 데이터·글로벌 스킬·사용자 MCP·PATH 보존, `tests/ned-060-rebuild1.test.ts`를 포함한 전체 설치본 테스트 통과(제외 0건, 실패 0건)를 확인했습니다. 사용자 PC의 Windows 10·11 실제 데스크톱 GUI, 표준 Zed(`agent_servers`)·Orca 실사용 및 실제 사내 LLM 서버에서의 장시간 코딩·디버깅 품질 비교는 현장 수용 확인 범위로 구분합니다.

## 설치 파일과 Windows 결과

제품 소스는 `78ba7d75bca4d90d078101fce0c7fccdb4d1c606`입니다. Windows Server에 최종 EXE를 새로 설치해 105건 중 105건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.6.0에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1396656239 bytes, SHA-256 `0742143ee720526360533295899baf531a6a6d753422b2a46c6cc0b4c12f3361`입니다. 준비본과 추출본의 61131개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.6.0-rebuild1-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.6.0-rebuild1-installer-audit.json) · [반입 TGZ](../downloads/README.md)
