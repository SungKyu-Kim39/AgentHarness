# Ned 0.5.0 검증

Ned `0.5.0`에 도입된 대화형 CLI 모드(`ned`), 비대화형 단발 실행(`ned run`), 무의존성 네이티브 Windows x64 콘솔 런처(`bin\ned.exe`), `CliRelay` 토큰 기반 `SidecarProxy` 격리, `HostTools`의 `AsyncLocalStorage` 문맥 전파·세션별 승인·worktree별 편집 큐 분리, 헤드리스 호스트(`Ned.exe --headless`) 수명 관리, 무제한 길이 `HKCU\Environment\Path` 등록·제거, 그리고 상태 관제 바(HUD) 레이블 정리 및 `CLI` 배지를 검증했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), Rust CLI 런처 단위 테스트(`rustc --test`), 호스트·ACP·CLI 번들 빌드 및 스모크 검사(`node scripts/ned-build.mjs`), 스킬 번들 무결성(`npm run skills:verify`, 50종), 문서-카탈로그 1:1 정합성 검증(`node scripts/verify-current-docs.mjs`), 신규 CLI 단위 검사(`host-lifecycle`, `cli-args`, `cli-relay`), 그리고 실제 고정 OpenCode `2.4.4` 엔진과 합성 모델 서버를 연결한 병렬 2-worktree CLI 격리·권한·읽기 전용·`opencode run` E2E 통합 검사(`cli-integration`, `subagents.integration`, `subagents-acp.integration`, `compaction.integration`)를 통과했습니다.

Windows Server 2022에서 새 소스 빌드 편집기(`Ned-editor-0.5.0.exe`)와 네이티브 CLI 런처(`Ned-cli-0.5.0.exe`)를 컴파일하고, 최종 설치 EXE의 61,000+ 파일 바이트 대조, 1800자 이상 긴 기존 사용자 `PATH` 보존 및 설치·제거 시 `$INSTDIR\bin` 등록·정리, Windows 방화벽 인터넷 차단 하의 `bin\ned.exe --version`/`--help` 실행, `0.4.6-rebuild2`에서의 제자리 업데이트와 사용자 데이터 보존, 그리고 설치본 대상 전체 테스트(제외 0건, 실패 0건)를 검증합니다. 사용자 PC의 Windows 10·11 실제 터미널(Windows Terminal/PowerShell/CMD)·Orca ADE 병렬 실행·실제 사내 LLM 모델 대기열·외부망 물리 차단 환경 확인은 현장 수용 확인 범위로 구분합니다.

## 설치 파일과 Windows 결과

제품 소스는 `83dbe17c95b70e39d4d3133fb074c67a559dfaa5`입니다. Windows Server에 최종 EXE를 새로 설치해 107건 중 107건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.4.6-rebuild2에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1516780586 bytes, SHA-256 `8227e7a7b9c9be014c5b94b20751969e336a35143bb7bb7ffc599fdc26ba2b55`입니다. 준비본과 추출본의 61132개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.5.0-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.5.0-installer-audit.json) · [반입 TGZ](../downloads/README.md)
