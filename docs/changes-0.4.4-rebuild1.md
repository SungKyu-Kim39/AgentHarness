# Ned 0.4.4 rebuild1 변경 사항

0.4.4 정식 릴리스에 대한 교차 검토에서 식별된 P1 2건과 P2 4건(총 6건)을 모두 수정하고, Windows 설치본 검사 목록에 신규 회귀 테스트와 비-Ned 폴더 제거 거절 검증을 추가했습니다.

- **P1 · `api_contract_test` IP 기반 내부 포트·사내 경계 및 상태 변경 명시 승인 복원**: 대상 호스트를 실제 연결 IP로 해석해 루프백(`127.0.0.0/8`, `0.0.0.0`, `::1`, `::`, IPv4-mapped IPv6 `::ffff:127.x.x.x` 및 정규화 16진수 표기, 루프백으로 해석되는 DNS 별칭 포함)과 사내 사설 IP(`RFC1918`, IPv6 ULA `fc00::/7`)만 허용합니다. 모든 루프백 표기에서 Ned 내부 예약 포트를 일관 차단하고 검증된 IP를 연결 대상으로 고정합니다. 현재 세션의 Mock 서버나 읽기 전용(`GET`/`HEAD`) 검사는 호스트 권한 정책을 따르되, 실제 비-Mock 서버에 대한 상태 변경 요청(`POST`/`PUT`/`PATCH`/`DELETE`)은 전체 권한 모드에서도 명시적 승인창을 다시 요구합니다.
- **P1 · 전체 권한 셸 가드의 레지스트리 가져오기 및 PowerShell `-e` 보완**: 명령 인자에 하이브가 드러나지 않는 `reg import`와 `reg restore`/`load`/`unload`, 그리고 `HKCU` 자동 실행·정책 경로(`CurrentVersion\Run`, `Policies`, `Winlogon`, `Image File Execution Options`, `Environment`) 변경을 고위험으로 분류했습니다. PowerShell의 최단 인코딩 접두사 `-e`·`/e`·`/ec`와 `Start-Process -Verb:RunAs`/`-v RunAs`도 고위험으로 감지하며, `reg query`/`reg export`와 `powershell -ExecutionPolicy Bypass -File` 같은 일반 조회·실행은 계속 자동 승인합니다.
- **P2 · OpenViking `pendingCommit` 복구 404 fail-closed**: 응답 유실 후 `reconcileWrites`가 아카이브를 조회했을 때 `404`(`not_found`)가 반환되면 `OV_MEMORY_COMMIT_UNCONFIRMED`로 처리해 `pendingCommit`과 `uncommittedTurns`를 보존하고 `commitsScheduled`를 잘못 증가시키지 않습니다.
- **P2 · ACP `bind` 동시 소유권 경쟁 차단**: `EditorOwner`가 `sessionBindingFor`/`activateEditScope` 비동기 작업에 들어가기 전에 세션 소유권을 동기 예약하고 실패·연결 종료 시 롤백하며, 모든 세션 단위 RPC에서 연결 피어의 실제 소유권을 검증합니다.
- **P2 · 문서·다이어그램 생성 대기 중 타 프로젝트 편집 차단 해소**: `document_write`와 `diagram_generate`의 파일 생성 및 사용자 승인 대기를 전역 `editQueue` 밖에서 처리하고, 최종 경로 재확인과 쓰기 예약·파일 생성만 큐 안에서 수행합니다.
- **P2 · NSIS 제거기 Ned 설치 표식 사전 검증**: `Section "Uninstall"`이 바로가기·레지스트리·파일을 삭제하기 전에 `Ned.exe`, `resources\app.asar`, `resources\ned\agent.cjs`(또는 중단된 업그레이드 백업의 동일 표식) 존재를 확인해, Ned 설치 폴더가 아닌 디렉터리는 즉시 중단하고 보존합니다.
- **Windows 설치본 검사 확장**: `tests/ned-044-regressions.test.ts`를 Windows 설치본 테스트 묶음에 추가하고, Windows Server 2022 오프라인 스모크에서 비-Ned Electron 폴더에 대한 `Uninstall Ned.exe` 실행 거절과 파일 보존을 직접 검증합니다.

[권한 설정 안내](approval-modes.md) · [검증 기록](validation-0.4.4-rebuild1.md)
