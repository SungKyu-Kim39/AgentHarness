# Ned 0.5.0 rebuild4 검증

Ned `0.5.0 rebuild 4`는 다음 두 가지 현장 문제를 해결한 유지보수 리빌드입니다.
- Orca 오케스트레이터에서 `ned` 에이전트가 `%USERPROFILE%\.agents\skills\orchestration` 스킬, `OPENCODE_CONFIG_DIR/AGENTS.md` 상시 지침, 세션별 `ORCA_*` 환경·CLI `PATH`에 접근하지 못하던 문제
- 세션 도중 `ned_host_terminal_status`가 `"Invalid uuid"` / `"현재 대화·프로젝트의 터미널 작업만 제어할 수 있습니다."`로 실패한 뒤 단일 작업 교착 또는 전역 `OwnedCommand.uncertain` 영구 잠금으로 모든 `ned_host_run_terminal` 호출이 에이전트 재시작 전까지 계속 실패하던 문제

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 호스트·ACP·CLI 번들 빌드(`node scripts/ned-build.mjs`), 문서-카탈로그 정합성 검증(`node scripts/verify-current-docs.mjs`), 그리고 대상 회귀·통합 검사(`tests/owned-command.test.ts`, `tests/terminal.test.ts`, `tests/skills.test.ts`, `tests/cli-args.test.ts`, 실제 고정 OpenCode `2.4.4` 엔진 기반 `tests/cli-integration.test.ts`: 지연 종료 자가 복구, `terminalEnvironment` 호스트 `ORCA_*` 차단 + 호출 세션 오버레이, `terminal_status`/`stop_terminal` `id` 생략·비-UUID 복구 안내, Orca 세션 전용 `orchestration`/`orca-cli` 화이트리스트 로드 및 타 세션·비공개 스킬 차단, `ned acp`에서 `/orchestration` 확장 및 `OPENCODE_CONFIG_DIR/AGENTS.md` 1회 주입)를 통과했습니다.

Windows Server 2022에서 `cli-assets-build` 워크플로로 정적 Rust 런처(`Ned-cli-0.5.0-rebuild4.exe`)와 Ned 브랜딩 `opencode-cli-0.5.0-rebuild4.exe`를 빌드·검증했고, Zed 편집기는 변경이 없어 기존 검증본(`Ned-editor-0.5.0.exe`, `editor_run=48235716040`)을 재사용했습니다. 이후 최종 설치 EXE의 Windows Server 2022 오프라인 설치(Windows 방화벽 인터넷 차단), `0.5.0-rebuild3` → `0.5.0-rebuild4` 제자리 업데이트 및 사용자 데이터·글로벌 스킬·사용자 MCP·장문 PATH 보존, 그리고 설치본 대상 전체 테스트(실제 Windows `cmd`/`powershell` 인라인 완료·실행 중 ID 안내·`id` 생략 조회/중지·중지 후 복구 및 Orca `orchestration` ACP 통합 검증 포함, 제외 0건, 실패 0건)를 통과했습니다. 사용자 PC의 Windows 10·11 실제 데스크톱과 Orca GUI 앱에서 오케스트레이터 실행 및 장시간 터미널 작업 연속 사용 확인은 현장 수용 확인 범위로 구분합니다.

## 설치 파일과 Windows 결과

제품 소스는 `58be8a41de39f3ef6e1e9b5ed4223fd87a094fb3`입니다. Windows Server에 최종 EXE를 새로 설치해 112건 중 112건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.5.0-rebuild3에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1490650827 bytes, SHA-256 `ee6d07d6bf7f592e0b0b063e3759b5230f89680bf5302e95a8f830429149c570`입니다. 준비본과 추출본의 61144개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.5.0-rebuild4-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.5.0-rebuild4-installer-audit.json) · [반입 TGZ](../downloads/README.md)
