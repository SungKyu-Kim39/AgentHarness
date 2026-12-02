# Ned 0.4.5 검증

0.4.4-rebuild1 이후 역할별 멀티모델 라우팅(`compaction.model`, `subagents.roles`), `.ned/hooks.json` Post-Edit 자동 검증 훅(SHA-256 신뢰 고정·명시적 승인·동시 승인 중복 차단·전체 승인 해제 연동), Electron 플로팅 상태 관제 바(HUD), 번들 스킬 정리(`79종 → 50종`), 방법론 우선순위(Conductor 초기화 프로젝트 우선·EGM 명시 호출 전용), Playwright 단일 `browser_check` 통합 및 내장 Office/HWP/PDF 문서 도구 제거를 반영했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 스킬 번들 무결성(`npm run skills:verify`, 50종), 문서 버전·스킬 수 검사(`node scripts/verify-current-docs.mjs`), `git diff --check`, Electron 호스트·`hud-preload.cjs` 번들 스모크, 전체 자동화 테스트(`npm test`)를 실행했습니다.

0.4.5는 제품 버전이 표시되는 편집기와 설치 파일을 새로 만듭니다. 새 설치, `0.4.4-rebuild1`에서의 제자리 업데이트, 사용자 글로벌 스킬·설정·지식·MCP 등록 보존, `app.asar` 내 `hud-preload.cjs` 감사, `multi-model-routing`·`post-edit-hooks`·`hud-state`를 포함한 설치본 대상 검사를 Windows Server 2022에서 수행합니다. 직원 PC의 Windows 10·11에서 실제 GUI 화면(플로팅 HUD 렌더링·트레이 토글)과 사내 모델·사내 CA 서버·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.
