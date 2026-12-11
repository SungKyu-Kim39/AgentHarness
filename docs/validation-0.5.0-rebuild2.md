# Ned 0.5.0 rebuild2 검증

Ned `0.5.0 rebuild 2`는 Orca 오케스트레이터의 `opencode` 에이전트(`명령: ned`)에서 `ned --version` 버전 프로브(`tooOld`) 때문에 모델 조회가 중단되던 문제를 해결하고, Orca 워크스페이스 생성 시 전달되는 `--standalone` + `OPENCODE_CONFIG_CONTENT`에서 검증된 모델 선택자만 안전하게 추출해 Ned `CliRelay`로 연결하도록 보완한 유지보수 리빌드입니다.

Linux 환경에서 Rust CLI 런처 단위 테스트(`rustc --test`, `orca_process_and_version_detection` 포함 3/3), TypeScript 타입 검사(`npm run typecheck`), 호스트·ACP·CLI 번들 빌드(`node scripts/ned-build.mjs`), 문서-카탈로그 정합성 검증(`node scripts/verify-current-docs.mjs`), CLI 인자·환경·브랜딩 단위 검사(`cli-args.test.ts`, `cli-relay.test.ts`, `cli-tui-branding.test.mjs`), 그리고 실제 고정 OpenCode `2.4.4` 엔진 기반 Orca 전체 흐름 통합 검사(`cli-integration.test.ts`: 일반 `--version`=`Ned 0.5.0` vs Orca 프로브 `--version`=`2.4.4`, `ned models`, `ned acp` `initialize`의 `sessionCapabilities.delete` → `session/new` → `session/set_config_option` → `session/delete`)를 통과했습니다.

Windows Server 2022에서 `cli-assets-build` 워크플로(`48703397752`)로 Win32 `CreateToolhelp32Snapshot`/`is_stdout_console` 부모 프로세스 감지가 포함된 정적 Rust 런처(`Ned-cli-0.5.0-rebuild2.exe`)와 Ned 브랜딩 `opencode-cli-0.5.0-rebuild2.exe`를 컴파일·검증했고, Zed 편집기는 변경이 없어 기존 검증본(`Ned-editor-0.5.0.exe`, `editor_run=48235716040`)을 재사용했습니다. 이후 최종 설치 EXE의 Windows Server 2022 오프라인 설치(Windows 방화벽 인터넷 차단), `0.5.0-rebuild1` → `0.5.0-rebuild2` 제자리 업데이트 및 사용자 데이터·글로벌 스킬·사용자 MCP·장문 PATH 보존, 그리고 설치본 대상 전체 테스트(제외 0건, 실패 0건)를 통과했습니다. 사용자 PC의 Windows 10·11 실제 Orca 앱 GUI에서 `opencode` 에이전트 모델 불러오기 및 워크스페이스 생성 확인은 현장 수용 확인 범위로 구분합니다.

## 설치 파일과 Windows 결과

제품 소스는 `5f5e40ca0f33d295355229d042a25bb0a2f55140`입니다. Windows Server에 최종 EXE를 새로 설치해 109건 중 109건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.5.0-rebuild1에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1490634807 bytes, SHA-256 `13778221daf116e90c2faac691c0be173c993e6e52e55c5b657d4432b9d449c8`입니다. 준비본과 추출본의 61138개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.5.0-rebuild2-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.5.0-rebuild2-installer-audit.json) · [반입 TGZ](../downloads/README.md)
