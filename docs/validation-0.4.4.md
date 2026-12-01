# Ned 0.4.4 검증

0.4.3 정식 릴리스 이후 전체 코드 검토 보완 6건(ACP `bind` 모드 백엔드 검증, 시스템 CA 일관 적용, NSIS 제거기 사전 검사, OpenViking 아카이브 `not_found`/`already_covered`/상한 처리, `document_write`/`diagram_generate` 쓰기 예약 및 `api_mock_server` 슬롯 예약, 내부 예약 포트와 HWPX 폴백 ZIP·감사 훅 제한)과 **전체 권한** 셸 가드·도구 승인 정책 조정을 반영했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 스킬 번들 무결성(`npm run skills:verify`), 문서 버전·스킬 수 검사(`node scripts/verify-current-docs.mjs`), NSIS 설치·제거 스크립트 컴파일(`makensis`), 전체 자동화 테스트(`npm test`)를 실행했습니다.

0.4.4는 제품 버전이 표시되는 편집기와 설치 파일을 새로 만듭니다. 새 설치, 0.4.3에서의 제자리 업데이트, 사용자 글로벌 스킬·설정·지식·MCP 등록 보존과 설치본 대상 검사를 Windows Server 2022에서 수행합니다. 직원 PC의 Windows 10·11에서 실제 GUI 화면과 사내 모델·사내 CA 서버·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.
