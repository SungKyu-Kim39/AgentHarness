# Ned 0.4.4 rebuild1 검증

0.4.4 교차 검토에서 지적된 P1 2건과 P2 4건(총 6건)을 수정하고, 6건의 재현·회귀 시나리오를 담은 `tests/ned-044-regressions.test.ts`를 Linux 전체 테스트와 Windows 설치본 테스트 묶음(`scripts/windows-test-bundle.mjs`)에 모두 포함했습니다.

Linux 환경에서 `npm run typecheck`, `npm run skills:verify`(79개), `node scripts/verify-current-docs.mjs`, NSIS `makensis` 컴파일, `npm test`를 실행했습니다. Windows Server 2022 오프라인 스모크에서는 새 설치, 0.4.4에서의 제자리 업데이트, 설치본 테스트 묶음(신규 0.4.4 회귀 테스트 포함), 비-Ned 폴더에 대한 `Uninstall Ned.exe` 실행 거절과 파일 보존을 함께 확인합니다.

편집기 바이너리는 0.4.4에서 빌드한 `Ned-editor-0.4.4.exe`를 그대로 재사용합니다. 직원 PC의 Windows 10·11 GUI와 실제 사내 CA·사내 모델·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.
