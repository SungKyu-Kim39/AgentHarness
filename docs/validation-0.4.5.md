# Ned 0.4.5 검증

0.4.4-rebuild1 이후 역할별 멀티모델 라우팅(`compaction.model`, `subagents.roles`), `.ned/hooks.json` Post-Edit 자동 검증 훅(SHA-256 신뢰 고정·명시적 승인·동시 승인 중복 차단·전체 승인 해제 연동), Electron 플로팅 상태 관제 바(HUD), 번들 스킬 정리(`79종 → 50종`), 방법론 우선순위(Conductor 초기화 프로젝트 우선·EGM 명시 호출 전용), Playwright 단일 `browser_check` 통합 및 내장 Office/HWP/PDF 문서 도구 제거를 반영했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 스킬 번들 무결성(`npm run skills:verify`, 50종), 문서 버전·스킬 수 검사(`node scripts/verify-current-docs.mjs`), `git diff --check`, Electron 호스트·`hud-preload.cjs` 번들 스모크, 전체 자동화 테스트(`npm test`)를 실행했습니다.

0.4.5는 제품 버전이 표시되는 편집기와 설치 파일을 새로 만듭니다. 새 설치, `0.4.4-rebuild1`에서의 제자리 업데이트, 사용자 글로벌 스킬·설정·지식·MCP 등록 보존, `app.asar` 내 `hud-preload.cjs` 감사, `multi-model-routing`·`post-edit-hooks`·`hud-state`를 포함한 설치본 대상 검사를 Windows Server 2022에서 수행합니다. 직원 PC의 Windows 10·11에서 실제 GUI 화면(플로팅 HUD 렌더링·트레이 토글)과 사내 모델·사내 CA 서버·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.

## 설치 파일과 Windows 결과

제품 소스는 `0a5eb1ba54c9248b62db54689dce9cc522d4aba7`입니다. Windows Server에 최종 EXE를 새로 설치해 86건 중 86건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.4.4-rebuild1에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1541497574 bytes, SHA-256 `dda56c1cea6bae9cf61a200609347b3d4a433a637cc37a5b8a5986ec7f11cb1f`입니다. 준비본과 추출본의 60585개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.4.5-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.4.5-installer-audit.json) · [반입 TGZ](../downloads/README.md)
