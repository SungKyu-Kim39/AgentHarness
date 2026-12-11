# Ned 0.5.0 rebuild3 검증

Ned `0.5.0 rebuild 3`은 다음 두 가지 문제를 해결한 유지보수 리빌드입니다.
- CLI·Orca가 백그라운드 호스트를 `Ned.exe --headless`로 자동 기동할 때 Chromium 내장 `--headless` 스위치와 충돌해 시스템 트레이 우클릭 메뉴가 보이지 않던 문제(`--ned-background` / `--ned-no-tray` 분리 및 `windowsHide: false` 적용)
- Orca 오케스트레이터에서 워크트리를 네이티브 채팅(Chat / ACP)으로 열어 메시지를 보낼 때 `agent.ts`가 외부 `mcpServers`/`additionalDirectories`를 `-32000`으로 거절하고 `initialize.authMethods`에 `opencode-login`이 남아 Orca가 `"OpenCode requires sign-in"`으로 세션을 종료하던 문제

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 호스트·ACP·CLI 번들 빌드(`node scripts/ned-build.mjs`), 문서-카탈로그 정합성 검증(`node scripts/verify-current-docs.mjs`), `buildBackgroundHostArgs` 회귀 검사(`tests/cli-args.test.ts`), 그리고 실제 고정 OpenCode `2.4.4` 엔진 기반 통합 검사(`cli-integration.test.ts`, `subagents-acp.integration.test.ts`, `editor-launch.test.ts`, `user-mcp.test.ts`: `initialize.authMethods === []`, Orca `mcpServers` + `additionalDirectories`가 포함된 `session/new` → `session/set_config_option` → `session/prompt`(`stopReason: "end_turn"`) → `session/delete` 전 과정)를 통과했습니다.

Windows Server 2022에서 `cli-assets-build` 워크플로로 정적 Rust 런처(`Ned-cli-0.5.0-rebuild3.exe`)와 Ned 브랜딩 `opencode-cli-0.5.0-rebuild3.exe`를 빌드·검증했고, Zed 편집기는 변경이 없어 기존 검증본(`Ned-editor-0.5.0.exe`, `editor_run=48235716040`)을 재사용했습니다. 이후 최종 설치 EXE의 Windows Server 2022 오프라인 설치(Windows 방화벽 인터넷 차단), `0.5.0-rebuild2` → `0.5.0-rebuild3` 제자리 업데이트 및 사용자 데이터·글로벌 스킬·사용자 MCP·장문 PATH 보존, 그리고 설치본 대상 전체 테스트(실제 설치본 기반 Orca Chat `mcpServers` 제거 + `session/prompt` 및 `--ned-background` 인자 검증 포함, 제외 0건, 실패 0건)를 통과했습니다. 사용자 PC의 Windows 10·11 실제 데스크톱에서 시스템 트레이 우클릭 메뉴 표시와 Orca 앱 GUI 워크트리 Chat 메시지 전송·응답 확인은 현장 수용 확인 범위로 구분합니다.
