# Ned 0.4.6 rebuild1 검증

`0.4.6` 이후 OpenViking 지식 노트 세대 검증 및 `content/reindex` 전환(`src/main/openviking.ts`), OpenCode `2.4.4` 하위 세션 자동 완료/취소 재개 차단(`distribution/subagents.ts`), ACP `SseError` 완화(64 MiB SSE 상한·`Accept-Encoding: identity`·`SseError` 분류), `ModelGateway`의 `context_length_exceeded` wire 코드 보존(`src/main/model-gateway.ts`, `src/main/model-http-error.ts`), 그리고 Windows 설치본 검증 묶음에 실제 엔진 기반 하위 에이전트·ACP 재로딩·문맥 초과 압축 통합 검사 편입 및 fail-closed 강제를 반영했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 스킬 번들 무결성(`npm run skills:verify`, 50종), 문서 검사(`node scripts/verify-current-docs.mjs`), `git diff --check`, ACP 소스 해시 202개 검증(`node scripts/prepare-acp.mjs`), 호스트·ACP·preload 빌드(`node scripts/ned-build.mjs`), 그리고 고정 Linux OpenCode `2.4.4` 실제 엔진을 연결한 `subagents.integration`·`subagents-acp.integration`·`compaction.integration`과 `openviking-diagnostics`·`sse-resilience`·`subagents`·`message-delivery`·`terminal`·`zed-settings`·`hud-state`·`user-mcp` 테스트를 실행했습니다.

`0.4.6-rebuild1`은 Zed `1.31.0` 편집기(`Ned-editor-0.4.6.exe`, Actions 실행 `47010521839`)를 그대로 재사용하고 갱신된 호스트·ACP 브리지·중계기와 강화된 Windows 테스트 번들로 설치 EXE와 오프라인 TGZ를 새로 만듭니다. 새 설치, `0.4.6`에서의 제자리 업데이트, 사용자 설정·글로벌 스킬·지식·MCP 등록 보존, 그리고 실제 `opencode-cli.exe` `2.4.4`를 연결한 하위 에이전트·ACP 재로딩·문맥 초과 압축 복구를 포함한 설치본 대상 검사를 Windows Server 2022에서 수행합니다. 직원 PC의 Windows 10·11 실제 GUI 화면과 사내 모델 서버·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.

<!-- windows-verification -->
