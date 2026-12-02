# Ned 0.4.5 rebuild2 검증

0.4.5 rebuild1의 플로팅 **상태 관제 바(HUD)**를 멀티 프로젝트·멀티 세션 동시 관제 구조로 보완하고, `tests/hud-state.test.ts`(3개 동시 프로젝트 세션의 독립 상태·컨텍스트·변경 파일·하위 에이전트·훅 상태·오류/세션 격리), `tests/post-edit-hooks.test.ts`(`.ned/hooks.json` 존재 감지, `session` 포함 훅 알림, `spec_workflow(init)` 편집 집계), `tests/hud-preload.test.ts`(`hud-window.ts` 인라인 스크립트 문법·`innerHTML` 미사용·창 높이 자동 계산)을 검증했습니다.

Linux 환경에서 `npm run typecheck`, `npm run skills:verify`(50종), `node scripts/verify-current-docs.mjs`, `git diff --check`, 호스트·프리로드 번들 스모크와 대상 테스트 묶음을 실행했습니다. Windows Server 2022 오프라인 스모크에서는 새 설치, 0.4.5 rebuild1에서의 제자리 업데이트, 사용자 MCP 관리 창 GUI 검증, 설치본 대상 테스트 묶음을 확인합니다.

편집기 바이너리는 0.4.5에서 빌드한 `Ned-editor-0.4.5.exe`를 그대로 재사용합니다. 직원 PC의 Windows 10·11 GUI에서 여러 프로젝트 창을 동시에 열어 실행하는 실사용 확인은 현장 확인 범위입니다.

## 설치 파일과 Windows 결과

제품 소스는 `1ccf3d04a4a0c3640ed0a7368c7feb36631be4a1`입니다. Windows Server에 최종 EXE를 새로 설치해 89건 중 89건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.4.5-rebuild1에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1541514056 bytes, SHA-256 `c9ee95d03f425ae3cf579c17d0951581c5c07d6ef4e23f1f2833b559ebe3601f`입니다. 준비본과 추출본의 60591개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.4.5-rebuild2-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.4.5-rebuild2-installer-audit.json) · [반입 TGZ](../downloads/README.md)
