# Ned 0.4.4 변경 사항

0.4.3 정식 릴리스의 전체 코드 검토로 식별한 신뢰성·보안 경계 6건을 보완하고, **전체 권한** 모드에서 일상적인 개발 명령과 도구가 과도하게 승인 팝업을 띄우지 않도록 기준을 조정했습니다.

- **전체 권한 셸 가드 기준 완화**: `run_terminal`의 고위험 셸 가드를 실제 PC·운영체제 손상 위험이 있는 명령(디스크·파티션 조작, 전원·부팅 제어, `HKLM`/`HKCR`/`HKU` 등 시스템 레지스트리 변경, 서비스·방화벽·계정 변경, `C:\Windows`·`Program Files`·사용자 프로필 루트·드라이브 루트 대상 강제 삭제), UAC 권한 상승(`-Verb RunAs`), 난독화 실행(`-EncodedCommand`/`-ec`), 파괴적 원격 푸시(`git push --force`) 중심으로 재정비했습니다. 일반 로컬 HTTP 테스트(`curl`, `Invoke-WebRequest`), 읽기 전용 조회(`reg query`, `sc query`, `netsh show`), 프로젝트 내 임시 산출물 정리(`Remove-Item -Recurse -Force dist\*`), 일반 스크립트 실행(`powershell -File`)은 전체 권한 모드에서 바로 실행합니다.
- **전체 권한 도구 승인 정합성 개선**: `manage_python_venv`(`freeze`/`install`/`uninstall`), `worktree_sandbox`(`discard`), `api_contract_test`가 모드와 무관하게 강제 확인창을 띄우던 경로를 호스트 권한 정책에 맞춰 정리했습니다. **승인 요청**과 **프로젝트 파일 자동 승인** 모드에서는 계속 확인창을 띄우고, **전체 권한** 모드에서는 자동 승인합니다. 사용자가 슬래시 명령으로 호출하는 `user_mcp_call`은 기존과 같이 매 호출마다 명시적으로 확인합니다.
- **ACP 세션 모드 신뢰 경계 보강**: 편집기가 `bind` RPC로 전달하는 모드 문자열을 신뢰하지 않고 엔진에 저장된 실제 세션 모드로 재검증하도록 수정했습니다. 일시적인 상태 조회 실패 시 기존 `plan`/`build` 모드 표시를 유지하고, `rea` 모드만 갱신 중 닫힘(fail-closed) 원칙을 유지합니다.
- **사내 자체 서명 CA(시스템 인증서 저장소) 일관 적용**: 모델 게이트웨이, OpenViking 및 API 계약 테스트 HTTP 클라이언트, 사용자 MCP HTTP 클라이언트가 모두 OS 시스템 CA와 기본 CA를 함께 신뢰하도록 `src/main/tls-ca.ts`로 통일했습니다.
- **NSIS 제거기 사전 안전 검사 강화**: 제거 섹션이 바로가기·레지스트리·설치 파일을 건드리기 전에 설치 경로를 정규화하고 드라이브 루트·사용자 개인 데이터 경로 여부와 Ned 실행 중 파일 잠금을 먼저 검사하도록 보강했습니다.
- **OpenViking 기억 아카이브 복구·동시성·격리 보완**: 존재하지 않는 아카이브(`404`/`not_found`)의 무한 재조회와 이미 처리된(`already_covered`) 아카이브 재시도를 정리하고 세션당 복구 이력을 최대 64건으로 제한했습니다. `document_write`와 `diagram_generate`가 공유 편집 큐와 쓰기 경로 예약을 따르도록 맞추고, `api_mock_server`의 동시 승인 대기 중 최대 2개 슬롯 경쟁을 차단했습니다. 편집기 네트워크 포트를 내부 예약 포트 목록에 포함하고, HWPX Python 폴백 경로에 64 MiB 압축 해제 상한과 `sys.addaudithook` 격리를 추가했습니다.
- **업데이트 보존**: 0.4.3에서 제자리 업데이트할 때 기존 설정, 대화, OpenViking 지식, 글로벌 스킬, 권한 모드와 사용자 MCP 등록을 그대로 유지합니다.

[권한 설정 안내](approval-modes.md) · [사용자 스킬과 MCP 안내](extension-guide.md) · [검증 기록](validation-0.4.4.md)
