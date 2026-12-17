# Ned 0.6.1 rebuild2 검증

Ned `0.6.1 rebuild 2`는 `bin\ned.exe`에 Windows Job Object(`KILL_ON_JOB_CLOSE`)를 적용해 고아 프로세스 잔류를 차단하고, `ned acp` 임대 핸드오프로 세션당 중간 `Ned.exe` 헬퍼 프로세스를 제거한 유지보수 리빌드입니다.

Linux 환경에서 Rust CLI 런처 단위 테스트(`rustc --test`, 3건 통과), 실제 컴파일 런처의 `keepHelper: false` 즉시 헬퍼 회수 검증(`tests/cli-tui-branding.test.mjs`), TypeScript 타입 검사(`npm run typecheck`), 문서 정합성 검사(`node scripts/verify-current-docs.mjs`), `git diff --check`, 그리고 관련 단위·통합 테스트(`tests/host-lifecycle.test.ts`의 `AgentOwner` ACP 임대 핸드오프·중복 차단·만료 검증 및 `tests/buffer-check.test.ts`, `tests/cli-args.test.ts`, `tests/cli-relay.test.ts`, `tests/ned-061-harness.test.ts` — 총 22건 통과, 실패 0건)를 확인했습니다. 실제 Windows x64 `bin\ned.exe`의 Job Object 고아 차단 테스트와 OpenCode 엔진 기반 `ned acp` 핸드오프 E2E 테스트는 Windows Server 2022 설치본 검증(`offline-install`)에서 실행합니다. 사용자 PC의 Windows 10·11 실제 데스크톱 GUI, Orca 다중 프로젝트 실사용 및 실제 사내 LLM 서버 검증은 현장 수용 확인 범위로 구분합니다.
