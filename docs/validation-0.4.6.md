# Ned 0.4.6 검증

`0.4.5-rebuild2` 이후 하위 에이전트 ACP 스트리밍 투영 차단(`distribution/ned/acp-filter.ts`), Zed `settings.json` `terminal.shell` 외부 태그 열거형(`with_arguments`) 교정 및 구형 설정 자동 이관, 그리고 Zed `1.31.0`·OpenCode `2.4.4`·Electron `45.6.0`·OpenViking `0.5.7`·Ghidra `12.2`·Temurin JDK `21.0.13.1+2`·agent-desktop `1.4.0`·Mermaid `12.4.1` 일괄 최신화를 반영했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 스킬 번들 무결성(`npm run skills:verify`, 50종), 문서 버전·스킬 수 검사(`node scripts/verify-current-docs.mjs`), `git diff --check`, OpenCode `2.4.4` ACP 소스 해시 202개 검증(`node scripts/prepare-acp.mjs`), 호스트·에이전트·preload 번들 스모크(`node scripts/ned-build.mjs`), 그리고 `message-delivery`·`terminal`·`editor-preferences`·`zed-settings`·`hud-state`·`post-edit-hooks`·`multi-model-routing`·`user-mcp`·`studio-policy` 단위 테스트를 실행했습니다.

`0.4.6`은 Zed `1.31.0` 기반 편집기(`Ned-editor-0.4.6.exe`)와 Electron `45.6.0`·OpenViking `0.5.7`·Ghidra `12.2`·agent-desktop `1.4.0`·OpenCode `2.4.4` 런타임이 포함된 설치 파일을 새로 만듭니다. 새 설치, `0.4.5-rebuild2`에서의 제자리 업데이트, 사용자 글로벌 스킬·설정·지식·MCP 등록 보존, 구형 `terminal.shell` 자동 이관 및 `message-delivery` 하위 에이전트 필터링을 포함한 설치본 대상 검사를 Windows Server 2022에서 수행합니다. 직원 PC의 Windows 10·11에서 실제 GUI 화면(Zed 1.31.0 설정 경고 미발생·하위 에이전트 Thinking 연속 스트리밍·플로팅 HUD)과 사내 모델·사내 CA 서버·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.

## 설치 파일과 Windows 결과

제품 소스는 `8e9d89db218dab5a5c8dd32435623da8902d3e48`입니다. Windows Server에 최종 EXE를 새로 설치해 91건 중 91건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.4.5-rebuild2에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1516572710 bytes, SHA-256 `270b66bbea8260f7d0802e0cb669ad53b58ee33f8f218fbaf64314ad528ffb51`입니다. 준비본과 추출본의 61120개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.4.6-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.4.6-installer-audit.json) · [반입 TGZ](../downloads/README.md)
