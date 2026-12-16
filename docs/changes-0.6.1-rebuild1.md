# Ned 0.6.1 rebuild 1 변경 사항

Ned `0.6.1 rebuild 1`은 Orca 네이티브 채팅처럼 편집기 버퍼 조회(`fs.readTextFile`)를 지원하지 않는 외부 ACP 클라이언트(`ned acp`)에서 파일 수정 시 매번 `"Editor buffer check unavailable"` 오류가 발생하던 회귀를 수정한 유지보수 리빌드입니다.

## 주요 수정 사항

### 1. 비-편집기 외부 ACP 클라이언트(`ned acp`)의 버퍼 검사 오차단 해소
- **원인**:
  - `0.6.0`에서 상태 관제 바(HUD)의 `ACP` 배지 구분과 순정 Zed 미저장 버퍼 보호를 위해 `ned acp`의 세션 `origin`을 `'cli'`에서 `'acp'`로 변경했습니다.
  - 그러나 `AgentOwner.checkBuffer()`가 `'acp'` 세션을 모두 편집기 버퍼 검사 경로로 보낸 뒤, `distribution/ned/agent.ts`가 클라이언트의 `clientCapabilities.fs.readTextFile === true`를 일괄 요구하면서 `fs.readTextFile`을 선언하지 않는 Orca 네이티브 채팅·비-편집기 ACP 클라이언트에서 모든 파일 수정(`propose_edit`, `patch_file`, `delete_file`, `ast_search(apply=true)`)이 `"Editor buffer check unavailable"`로 차단됐습니다.
- **수정**:
  - `distribution/ned/buffer-check.ts`에 `runAcpBufferCheck()`를 추가해 `ned acp`(`NED_ACP_CLI_TOKEN`) 경로에서 클라이언트가 `fs.readTextFile`을 지원하지 않으면 미저장 편집기 버퍼가 없는 비-편집기 클라이언트로 간주하고 `{ matches: true, attempts: 0, skipped: true }`로 안전하게 통과시킵니다.
  - 순정 Zed처럼 `clientCapabilities.fs.readTextFile === true`를 선언한 ACP 편집기 클라이언트에서는 기존과 동일하게 `verifyEditorBuffer()`를 실행해 미저장 편집기 변경 보호를 그대로 유지합니다.
  - `AgentOwner.checkBuffer()`에서 `'acp'` 세션의 `cliPeers` 연결 생존 여부를 먼저 확인하고, `agent.ts`에서 `session/prompt`마다 활성 세션의 LRU 순서를 갱신해 장시간 다중 세션 사용 중 활성 세션이 추적 목록에서 밀려나는 상황을 예방했습니다.

### 2. 회귀 테스트 보강
- `tests/buffer-check.test.ts`: `runAcpBufferCheck()` 단위 테스트를 추가해 외부 ACP(`canRead=false`) 통과, 외부 편집기(`canRead=true`) 미저장 변경 차단, 세션/연결 부재 시 fail-closed 차단을 검증합니다.
- `tests/cli-integration.test.ts`: Orca `ned acp` 통합 테스트에 `runtime.setEditorCheck(...)`를 연결해 `fs.readTextFile` 미지원 환경에서의 실제 `ned_host_propose_edit` 성공과, `fs.readTextFile: true` 선언 환경(순정 Zed 경로)에서의 깨끗한 버퍼 통과 및 미저장 변경 차단을 함께 검증합니다.

## 업그레이드 및 보존
- 업데이트 전 시스템 트레이의 Ned와 실행 중인 Ned CLI·ACP 세션(`ned host stop`)을 모두 종료한 뒤 `Ned-0.6.1-rebuild1-win-x64.exe`를 실행하세요.
- `0.6.1`에서 제자리 업데이트 시 `%APPDATA%\Ned`의 암호화 설정·권한·대화·OpenViking 지식·기억·글로벌 스킬·사용자 MCP 등록과 설치 폴더 내 개인 파일은 모두 보존됩니다.
