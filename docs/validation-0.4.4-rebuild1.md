# Ned 0.4.4 rebuild1 검증

0.4.4 교차 검토에서 지적된 P1 2건과 P2 4건(총 6건)을 수정하고, 6건의 재현·회귀 시나리오를 담은 `tests/ned-044-regressions.test.ts`를 Linux 전체 테스트와 Windows 설치본 테스트 묶음(`scripts/windows-test-bundle.mjs`)에 모두 포함했습니다.

Linux 환경에서 `npm run typecheck`, `npm run skills:verify`(79개), `node scripts/verify-current-docs.mjs`, NSIS `makensis` 컴파일, `npm test`를 실행했습니다. Windows Server 2022 오프라인 스모크에서는 새 설치, 0.4.4에서의 제자리 업데이트, 설치본 테스트 묶음(신규 0.4.4 회귀 테스트 포함), 비-Ned 폴더에 대한 `Uninstall Ned.exe` 실행 거절과 파일 보존을 함께 확인합니다.

편집기 바이너리는 0.4.4에서 빌드한 `Ned-editor-0.4.4.exe`를 그대로 재사용합니다. 직원 PC의 Windows 10·11 GUI와 실제 사내 CA·사내 모델·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.

## 설치 파일과 Windows 결과

제품 소스는 `a04c4176ae27ff4f6ac863124e50744decc9261d`입니다. Windows Server에 최종 EXE를 새로 설치해 77건 중 77건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.4.4에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1551525593 bytes, SHA-256 `7612603dc5b928ace5e4ce0111e02a40a7264e5d95229732cec8f2d375d33312`입니다. 준비본과 추출본의 65754개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.4.4-rebuild1-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.4.4-rebuild1-installer-audit.json) · [반입 TGZ](../downloads/README.md)
