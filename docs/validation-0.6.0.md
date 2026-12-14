# Ned 0.6.0 검증

Ned `0.6.0`은 내장 Zed 편집기(`Ned-editor.exe`)를 제거하고 **순수 로컬 AI 하네스(트레이 호스트 + 네이티브 CLI + ACP 서버)**로 전환한 릴리스입니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 호스트·ACP·CLI 번들 빌드(`node scripts/ned-build.mjs`), 문서-카탈로그 정합성 검증(`node scripts/verify-current-docs.mjs`), `0.6.0` 릴리스 정책 검사(`tests/release-policy.test.mjs`), ASAR 번들 내장 Zed 제거 확인(`tests/ned-host-bundle.test.mjs`), NSIS 컴파일 검사(`tests/ned-installer.test.mjs`), 순수 하네스 `HostLifecycle` 검사(`tests/host-lifecycle.test.ts`), 그리고 실제 고정 OpenCode `2.4.4` 엔진 기반 통합 검사(`tests/cli-integration.test.ts`: `ned models`, `ned acp`의 `origin: "acp"` 및 HUD 프로젝트 바인딩, Orca `orchestration`·`AGENTS.md` 주입, `OwnedCommand` 자가 복구 및 `terminal_status`/`stop_terminal` 복구)를 통과했습니다.

Windows Server 2022에서 `cli-assets-build` 워크플로로 정적 Rust 런처(`Ned-cli-0.6.0.exe`)와 Ned 브랜딩 `opencode-cli-0.6.0.exe`를 빌드·검증했고, 내장 Zed 빌드(`editor-source-build`) 없이 `release-build`로 설치 EXE를 패키징·감사했습니다. 이후 최종 설치 EXE의 Windows Server 2022 오프라인 설치(Windows 방화벽 인터넷 차단), `resources/zed` 미포함 확인, `0.5.0-rebuild4` → `0.6.0` 제자리 업데이트(기존 `resources/zed` 자동 제거 및 사용자 데이터·글로벌 스킬·사용자 MCP·장문 PATH 보존), 그리고 설치본 대상 전체 테스트(제외 0건, 실패 0건)를 통과했습니다. 사용자 PC의 Windows 10·11 실제 데스크톱에서 순정 Zed 외부 에이전트(`ned acp`)·Orca GUI 앱 연동과 실제 사내 LLM 모델 장시간 사용 확인은 현장 수용 확인 범위로 구분합니다.

## 설치 파일과 Windows 결과

제품 소스는 `ef3175945cf4232114f9ca6970afcd64e9d44bfb`입니다. Windows Server에 최종 EXE를 새로 설치해 101건 중 101건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.5.0-rebuild4에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1396646364 bytes, SHA-256 `8cb5a694f137b09a4a0ebe6cb40c5473a08ebf44e65c2b0be8422bed48db297b`입니다. 준비본과 추출본의 61130개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.6.0-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.6.0-installer-audit.json) · [반입 TGZ](../downloads/README.md)
