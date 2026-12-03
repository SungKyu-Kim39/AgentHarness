# Ned 0.4.6 rebuild1 변경 사항

`0.4.6` 배포 후 실제 사용과 엔진 통합 검토에서 확인된 6가지 결함을 일괄 보완했습니다. Zed `1.31.0` 편집기 바이너리는 변경하지 않고 기존 검증본(`Ned-editor-0.4.6.exe`)을 그대로 재사용하며, 호스트·ACP 브리지·중계기·지식 저장소·릴리스 검증 묶음을 수정했습니다.

## 핵심 수정 사항

1. **지식 노트 구본 덮어쓰기 경합 해결 (`src/main/openviking.ts`)**
   - 이전에는 백그라운드 의미 색인이 저장 시점의 `body`를 클로저로 보관한 채 `/api/v1/content/write`(`mode: "replace"`)를 재전송했습니다. 새 내용을 저장한 직후 이전 요청이 뒤늦게 `409 Conflict`로 실패하면 이전 재시도가 새 갱신 타이머를 취소하고 옛 본문으로 덮어쓸 수 있었습니다.
   - URI별 갱신 세대(`semanticGenerations`)를 추적해 새 저장·삭제·상위 디렉터리 재색인 이후에 도착한 구세대 `409` 재시도를 즉시 폐기하도록 수정했습니다. 또한 노트 백그라운드 의미 색인은 본문 재전송 대신 현재 저장본을 대상으로 `/api/v1/content/reindex`(`mode: "semantic_and_vectors"`, `force: true`, `recursive: false`, `admin: true`)만 수행하도록 변경해 구본 덮어쓰기 경로 자체를 제거했습니다.

2. **하위 에이전트 중지 후 부모 재개 및 완료 중복 전달 해결 (`distribution/subagents.ts`)**
   - OpenCode `2.4.4`는 `parentID`가 설정된 일반 자식 세션이 완료되거나 취소(`cancelled`)될 때마다 `<background-result kind="subagent">`를 부모 inbox에 자동 주입하고 부모를 다시 깨웁니다. 이로 인해 `0.4.6`에서는 하위 작업 완료 시 OpenCode 자체 알림과 Ned의 `/synthetic` 전달이 모두 부모를 실행해 답변이 2회 생성되고, `interruptSession()`으로 중지한 뒤에도 취소 알림이 부모를 깨워 불필요한 사내 모델 요청이 1회 더 발생하는 문제가 있었습니다.
   - Ned가 생성하는 하위 세션에 `metadata.codemodeAgent = { childID, structured: false }` 표식을 기록해 OpenCode `2.4.4`의 `SubagentReport`가 중복 알림·취소 재개를 수행하지 않도록 통제하고, Ned `Subagents`가 하위 작업 ID당 최대 1회(`!j.notified`, 결정적 `msg_ned_*` ID)만 결과를 전달하도록 일원화했습니다. `parentID`와 부모·자식 소속 관계, 비용 집계, 세션 메모리 제외는 그대로 유지합니다.

3. **ACP `SseError` (`Internal error: Internal service failure: {"errorName":"SseError"}`) 완화 및 복구 (`src/main/local-stream-fetch.ts`, `scripts/ned-build.mjs`, `distribution/ned/agent.ts`)**
   - `effect` 4.1.0의 `Sse.makeParser` 기본 이벤트 상한이 10 MiB이고 `packages/client/src/effect/generated/client.ts`의 `mapClientError`와 `ACPClient.classify`가 `SseError`를 처리하지 않아, 10 MiB를 넘는 SSE 이벤트가 도착하면 공유 `/api/event` 스트림이 `Effect.die` 결함으로 종료되며 편집기에 `{"errorName":"SseError"}`가 반복 노출되었습니다.
   - `localStreamFetch`가 로컬 엔진 요청에 `Accept-Encoding: identity`를 강제해 OpenCode `2.4.4`의 `HttpMiddleware.compression()`이 `text/event-stream`을 압축하지 못하도록 차단했습니다.
   - 빌드 시점의 고정 경계 esbuild 플러그인(`node-acp-sse-resilience`)으로 `event.subscribe`와 `session.log`의 `sseOptions.maxEventSize`를 64 MiB로 상향하고 `SseError`를 `ClientError` 및 `ServerUnavailableError`로 정상 분류하도록 보강했습니다. `agent.ts`의 백그라운드 `session.text.delta` 구독도 `Effect.retry`와 `Effect.catchCause`로 격리했습니다.

4. **문맥 한도 초과 HTTP 400 시 자동 압축·수동 `/compact` 축소 재시도 복구 (`src/main/model-gateway.ts`, `src/main/model-http-error.ts`)**
   - 사내 모델 서버가 문맥 한도 초과로 HTTP 400을 반환할 때, `ModelGateway`가 응답 본문의 `error.code`를 모두 `LV_MODEL_HTTP`로 덮어쓰고 한국어 메시지로 치환하면서 OpenCode `2.4.4`의 `classifyProviderFailure()`가 `context-overflow`를 인식하지 못했습니다. 그 결과 일반 턴의 자동 오버플로 압축(`reason: "overflow"`)과 수동 `/compact` 요청이 너무 클 때의 입력 축소 재시도(`compaction.ts`)가 모두 작동하지 않았습니다.
   - `classifyModelHttpError`가 비JSON 평문 응답과 `max_model_len`·`context_length_exceeded` 등 사내 vLLM/OpenAI 문구를 안전하게 분류하도록 확장하고, `ModelGateway`가 HTTP 4xx(429 제외) `context-limit` 오류에서는 사용자용 한국어 메시지(`[LV_MODEL_HTTP]`)를 유지한 채 wire `error.code`로 `context_length_exceeded`를 보존해 OpenCode의 자동 압축과 `/compact` 축소 재시도가 정상 동작하도록 수정했습니다.

5. **릴리스 검증 묶음에 실제 엔진 통합 검사 편입 및 Fail-Closed 강제 (`scripts/windows-test-bundle.mjs`, `.github/workflows/windows-offline-smoke.yml`, `scripts/publish-ned-release.mjs`)**
   - 기존 Windows 설치본 검사 묶음에서 빠져 있던 `subagents.integration`, `subagents-acp.integration`, `compaction.integration`, `sse-resilience`를 `windows-upgrade-test.cjs`에 포함했습니다.
   - `NED_REQUIRE_ENGINE_TESTS=1`(Windows 릴리스 스모크 자동 설정) 또는 `NED_TEST_RESOURCES`가 주어지면 엔진·ACP 브리지가 누락되었을 때 자동 제외(`skip`)하지 않고 즉시 실패하도록 변경했으며, `publish-ned-release.mjs`에서도 해당 엔진 통합 검사 통과 기록을 필수 조건으로 확인합니다.

- **업데이트 보존**: `0.4.6`에서 제자리 업데이트할 때 기존 설정, 대화, OpenViking 지식, 글로벌 스킬, 권한 모드와 사용자 MCP 등록을 그대로 유지합니다.

[검증 기록](validation-0.4.6-rebuild1.md)
