# Ned 0.4.6 rebuild1 검증

`0.4.6` 이후 OpenViking 지식 노트 세대 검증 및 `content/reindex` 전환(`src/main/openviking.ts`), OpenCode `2.4.4` 하위 세션 자동 완료/취소 재개 차단(`distribution/subagents.ts`), ACP `SseError` 완화(64 MiB SSE 상한·`Accept-Encoding: identity`·`SseError` 분류), `ModelGateway`의 `context_length_exceeded` wire 코드 보존(`src/main/model-gateway.ts`, `src/main/model-http-error.ts`), 그리고 Windows 설치본 검증 묶음에 실제 엔진 기반 하위 에이전트·ACP 재로딩·문맥 초과 압축 통합 검사 편입 및 fail-closed 강제를 반영했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 스킬 번들 무결성(`npm run skills:verify`, 50종), 문서 검사(`node scripts/verify-current-docs.mjs`), `git diff --check`, ACP 소스 해시 202개 검증(`node scripts/prepare-acp.mjs`), 호스트·ACP·preload 빌드(`node scripts/ned-build.mjs`), 그리고 고정 Linux OpenCode `2.4.4` 실제 엔진을 연결한 `subagents.integration`·`subagents-acp.integration`·`compaction.integration`과 `openviking-diagnostics`·`sse-resilience`·`subagents`·`message-delivery`·`terminal`·`zed-settings`·`hud-state`·`user-mcp` 테스트를 실행했습니다.

`0.4.6-rebuild1`은 Zed `1.31.0` 편집기(`Ned-editor-0.4.6.exe`, Actions 실행 `47010521839`)를 그대로 재사용하고 갱신된 호스트·ACP 브리지·중계기와 강화된 Windows 테스트 번들로 설치 EXE와 오프라인 TGZ를 새로 만듭니다. 새 설치, `0.4.6`에서의 제자리 업데이트, 사용자 설정·글로벌 스킬·지식·MCP 등록 보존, 그리고 실제 `opencode-cli.exe` `2.4.4`를 연결한 하위 에이전트·ACP 재로딩·문맥 초과 압축 복구를 포함한 설치본 대상 검사를 Windows Server 2022에서 수행합니다. 직원 PC의 Windows 10·11 실제 GUI 화면과 사내 모델 서버·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.

<!-- windows-verification -->

## 설치 파일과 Windows 결과

제품 소스는 `b75e8bb3f850fa1d27ba5d77d0546a9eed37c29c`입니다. Windows Server에 최종 EXE를 새로 설치해 99건 중 99건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.4.6에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1516578735 bytes, SHA-256 `3ffff4504d8c3bd959ea9295d492ab1fe165e731b3145af2306e29c2dc883750`입니다. 준비본과 추출본의 61123개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.4.6-rebuild1-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.4.6-rebuild1-installer-audit.json) · [반입 TGZ](../downloads/README.md)
