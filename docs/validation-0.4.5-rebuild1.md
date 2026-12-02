# Ned 0.4.5 rebuild1 검증

0.4.5 정식 릴리스에 **로컬 stdio MCP 서버**(`Server name`, `Command`, `Arguments`, 선택 작업 폴더 및 암호화 환경 변수) 등록·실행 지원을 추가하고, `tests/user-mcp.test.ts`(로컬 stdio 등록·암호화·`envKeys` 전용 노출·`keepEnv` 변경 차단·명시적 승인·비밀 마스킹/유출 차단·`sampling/createMessage` 거절·Ned 내부 경로 차단)와 `tests/user-mcp-window.fixture.ts`(`stdio` 폼 전환 확인)를 Linux 테스트와 Windows 설치본 검증 묶음에 모두 포함했습니다.

Linux 환경에서 `npm run typecheck`, `npm run skills:verify`(50종), `node scripts/verify-current-docs.mjs`, `git diff --check`, Electron 호스트·`user-mcp-preload` 번들 스모크, `tests/user-mcp.test.ts`를 실행했습니다. Windows Server 2022 오프라인 스모크에서는 새 설치, 0.4.5에서의 제자리 업데이트, 사용자 MCP 관리 창 GUI 검증(`stdio` 폼 전환 + HTTPS 등록), 설치본 대상 테스트 묶음(실제 Windows Job Object 슈퍼바이저 기반 로컬 stdio MCP 테스트 포함)을 확인합니다.

편집기 바이너리는 0.4.5에서 빌드한 `Ned-editor-0.4.5.exe`를 그대로 재사용합니다. 직원 PC의 Windows 10·11 GUI에서 실제 사내 로컬 MCP 바이너리·사내 모델·사내 CA·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.
