# Ned 0.6.1 rebuild1 검증

Ned `0.6.1 rebuild 1`은 Orca 네이티브 채팅 등 `fs.readTextFile`을 지원하지 않는 외부 ACP 클라이언트(`ned acp`)에서 파일 수정 시 `"Editor buffer check unavailable"` 오류가 발생하던 회귀를 수정한 유지보수 리빌드입니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 문서 정합성 검사(`node scripts/verify-current-docs.mjs`), `git diff --check`, 릴리스 정책 테스트(`tests/release-policy.test.mjs`), 그리고 관련 단위 테스트(`tests/buffer-check.test.ts`, `tests/cli-args.test.ts`, `tests/cli-relay.test.ts`, `tests/host-lifecycle.test.ts`, `tests/ned-061-harness.test.ts` — 21건 통과, 실패 0건)를 확인했습니다. 실제 OpenCode 엔진과 `ned acp` 프로세스를 구동하는 E2E 테스트(`tests/cli-integration.test.ts`의 Orca 비-편집기 파일 수정 통과 및 Zed `fs.readTextFile` 미저장 버퍼 차단 검증)는 Windows Server 2022 설치본 검증(`offline-install`)에서 실행합니다. 사용자 PC의 Windows 10·11 실제 데스크톱 GUI, Orca 네이티브 채팅 및 순정 Zed 실사용과 실제 사내 LLM 서버 검증은 현장 수용 확인 범위로 구분합니다.
