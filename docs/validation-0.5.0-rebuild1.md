# Ned 0.5.0 rebuild1 검증

Ned `0.5.0 rebuild 1`은 `0.5.0`의 Windows CLI 입력 먹통 현상(CUI → GUI → CUI 콘솔 단절)을 `bin\ned.exe` 직접 콘솔 상속 구조(`--internal-prepare` + `NED_CLI_SPEC` + stdin 리스 종료)로 해결하고, 고정 OpenCode `2.4.4` TUI 13개 파일을 SHA-256 검증 패치해 빌드한 Ned 브랜딩 `opencode-cli.exe`를 번들하며, Orca 오케스트레이터의 `opencode` 에이전트 모델 조회 경로(`ned models`, `ned acp`, `ned mini`, `--model`)를 추가한 유지보수 리빌드입니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), Rust CLI 런처 단위 테스트(`rustc --test`), 호스트·ACP·CLI 번들 빌드(`node scripts/ned-build.mjs`), 문서-카탈로그 정합성 검증(`node scripts/verify-current-docs.mjs`), 13개 TUI 파일 SHA-256 패치·변조 거부 및 컴파일된 Rust 런처 E2E 검사(`cli-tui-branding.test.mjs`), CLI 인자·릴레이 단위 검사(`cli-args.test.ts`, `cli-relay.test.ts`), 실제 고정 OpenCode `2.4.4` 엔진 기반 병렬 worktree·`opencode run`·`ned models`·`ned acp`(GUI 팝업 0회, `approved-projects.json` 미오염, 종료 시 일시 권한 해제) 통합 검사(`cli-integration.test.ts`), 실제 Linux PTY 대화형 입력·응답 E2E, 그리고 기존 ACP·MCP 회귀 검사(`subagents-acp.integration.test.ts`, `user-mcp.test.ts`)를 통과했습니다.

Windows Server 2022에서 `cli-assets-build` 워크플로(`48685496750`)로 정적 Rust CLI 런처(`Ned-cli-0.5.0-rebuild1.exe`)와 Ned 브랜딩 `opencode-cli-0.5.0-rebuild1.exe`를 컴파일해 구 OpenCode 문구 미잔존·Ned 로고/문구 포함·`--version` 실행을 확인했고, Zed 편집기는 변경이 없어 기존 검증본(`Ned-editor-0.5.0.exe`, `editor_run=48235716040`)을 재사용했습니다. 이후 최종 설치 EXE의 Windows Server 2022 오프라인 설치(Windows 방화벽 인터넷 차단), `0.5.0` → `0.5.0-rebuild1` 제자리 업데이트 및 사용자 데이터·글로벌 스킬·사용자 MCP·장문 PATH 보존, 그리고 설치본 대상 109건 전체 테스트(실제 설치본 `ned models`/`ned acp` 포함, 제외 0건, 실패 0건)를 통과했습니다. 사용자 PC의 Windows 10·11 실제 터미널(Windows Terminal/PowerShell/CMD) ConPTY 키보드 입력과 실제 Orca 앱 GUI 연동 확인은 현장 수용 확인 범위로 구분합니다.

## 설치 파일과 Windows 결과

제품 소스는 `e31d3754bd7460d7e6d5a02955b55c5329c0151d`입니다. Windows Server에 최종 EXE를 새로 설치해 109건 중 109건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.5.0에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1490622588 bytes, SHA-256 `5443679d9cb09a77541fbf1270408798ce64c15df9817b3e3512e25dae1d1641`입니다. 준비본과 추출본의 61133개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.5.0-rebuild1-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.5.0-rebuild1-installer-audit.json) · [반입 TGZ](../downloads/README.md)
