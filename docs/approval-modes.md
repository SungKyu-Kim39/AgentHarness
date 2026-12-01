# Ned 권한 설정

Ned 0.3.5부터 대화 입력창의 **권한** 메뉴와 Windows 알림 영역의 **Ned → 권한**에서 승인 방식을 선택할 수 있습니다. 최초 기본값은 **승인 요청**입니다.

선택한 모드는 모든 Ned 대화에 바로 적용됩니다. `%APPDATA%\Ned\permissions.json`에 저장하므로 프로젝트 전환, 재시작, 업데이트 후에도 유지됩니다. 모델 JSON을 교체해도 권한 설정은 그대로입니다. 전체 권한을 선택할 때 추가 확인창은 띄우지 않습니다.

0.3.7 수정 빌드 1부터 파일 변경에는 생성·수정뿐 아니라 `delete_file`을 통한 단일 텍스트 파일 삭제도 포함합니다. 삭제는 같은 권한 모드와 미저장 버퍼·외부 변경 검사를 거치며 원본을 스냅샷에 보관합니다. [삭제 범위와 복구 안내](ned-user-guide.md#file-deletion)를 확인하세요.

| 작업 구분 | 승인 요청 | 프로젝트 파일 자동 승인 | 전체 권한 |
| --- | --- | --- | --- |
| 프로젝트 파일 — 읽기 | 자동 승인 | 자동 승인 | 자동 승인 |
| 프로젝트 파일 — 생성·수정·삭제 | 승인 요청 | 자동 승인 | 자동 승인 |
| 프로젝트 외부 파일 — 읽기 (보호 경로 제외) | 승인 요청 | 승인 요청 | 자동 승인 |
| 프로젝트 외부 파일 — 생성·수정·삭제 | 원천 차단 | 원천 차단 | 원천 차단 |
| CMD / PowerShell | 승인 요청 | 승인 요청 | 자동 승인 (치명적 명령 최소 가드) |
| OpenViking 지식 저장·갱신·삭제 | 승인 요청 | 승인 요청 | 자동 승인 |
| Git 쓰기 / 빌드 / REA / agent-desktop | 승인 요청 | 승인 요청 | 자동 승인 |

승인이 필요한 경우 팝업 창은 활성 모니터 중앙의 최상단 레이어로 열려 Zed 편집기 창 앞에 표시됩니다.

## 전체 권한의 적용 범위

전체 권한에서는 지원하는 도구의 실행 승인을 자동으로 처리합니다. 파일 변경 도구의 프로젝트 경계와 보호 경로, 외부 변경 충돌, 저장하지 않은 편집 내용, 실행 대상, 중지·종료 상태는 계속 확인합니다. 파일 자동 승인만 선택한 경우에는 외부 파일 읽기, 셸 명령, 지식 저장·삭제, 빌드, 데스크톱 작업의 승인을 별도로 받습니다.

빌드와 GUI 앱은 일반 사용자 권한으로 실행되며 자체 파일·네트워크 동작을 할 수 있습니다. 화면과 지식 내용은 작업에 따라 설정한 사내 모델·임베딩 서버로 전달될 수 있습니다.

권한은 사용자가 정한 호스트 정책으로 처리합니다. AI가 작업의 위험을 평가해 대신 승인하는 방식은 아닙니다. 기본 스킬의 승인 안내도 이 모드를 따르며, 이미 허용한 도구 실행을 채팅에서 다시 묻지 않도록 합니다. 제품 범위나 유지할 기능을 정하는 질문은 여전히 사용자 판단이 필요합니다.

## 승인 모드로 되돌리기

**승인 요청** 또는 **모든 자동 승인 해제 · 승인 요청으로 전환**을 선택하면 자동 승인을 해제합니다. 모드 변경 시 대기 중인 승인과 진행 중인 도구에 취소 신호를 보냅니다. 이전 승인으로 뒤늦게 파일을 쓰지 않도록 다음 쓰기 전에도 상태를 확인합니다.

전달 여부가 불확실한 데스크톱 동작은 자동으로 다시 실행하지 않습니다. 설정 적용을 위한 재시작이 대기 중일 때도 새 작업을 시작하지 않습니다. Zed의 다른 창이나 새 대화가 오래된 전체 권한 값을 보내면 호스트 정책 버전을 확인해 거절하고 최신 상태를 사용합니다. 프로젝트 설정이나 임의 플러그인에서 이 모드를 바꾸거나 승인 API를 호출할 수는 없습니다.

## 요청·대화 단위로 잠시 허용하기

승인 요청 모드에서도 파일 수정 승인창에서 임시 자동 승인을 선택할 수 있습니다.

- **이번 수정 승인**과 기존 체크박스를 사용하면 이번 요청의 같은 프로젝트 파일 수정을 이어서 허용합니다.
- **현재 대화·프로젝트 자동 승인**은 같은 대화의 후속 메시지에도 적용됩니다. 0.3.3부터 지원하며, 0.3.2는 요청 단위 승인만 지원합니다.

임시 승인은 메모리에 보관합니다. 대화·프로젝트 전환, 중지, 재시작, 설정 적용을 위한 재시작 요청, 수동 해제 시 종료됩니다.

이 범위에서도 충돌, 편집 버퍼, 보호 경로와 스냅샷을 검사합니다. 빌드·앱 실행·데스크톱·외부 읽기·셸·지식 저장은 별도로 승인하며, 임시 파일 승인을 제품 결정에 대한 답으로 사용하지 않습니다. 엔진의 `always` 권한이나 모델 JSON에 영구 허용을 저장하지 않습니다. Zed에서 직접 코드를 편집하고 저장하는 동작은 AI 승인과 별개입니다.

## 프로젝트 외부 로컬 파일 읽기

`read_external_file`과 `list_external_directory`는 프로젝트 밖의 명시한 로컬 텍스트 파일(2 MiB 이하 UTF-8)과 폴더 목록(1,000개 이하)을 읽기 전용으로 조회합니다. **승인 요청**과 **프로젝트 파일 자동 승인** 모드에서는 승인창에서 확인 후 허용하고, **전체 권한** 모드에서는 자동 승인합니다.

`%APPDATA%\Ned`(암호화 설정·실행 토큰·`skills` 글로벌 스킬 폴더 포함), `%LOCALAPPDATA%\Ned-Launcher`, 구 `L-Vibe` 데이터 폴더, 설치 리소스 폴더, `%USERPROFILE%\.agents\skills`, 개인 `.opencode`·`Zed` 프로필, 사용자 자격증명 경로(`.ssh`, `.aws`, `.gnupg`, `.kube`, `.docker`, `.npmrc`, `.pypirc`, `.netrc`, `.git-credentials`)는 모드와 관계없이 차단합니다. `%APPDATA%\Ned\skills`는 글로벌 스킬 전용 도구(`skill_catalog`, `read_skill`, `/skill-<ID>`)로만 접근합니다. 외부 파일 생성·수정·삭제는 모든 모드에서 원천 차단합니다. Git 스테이징·커밋과 REA Ghidra 분석은 [예시와 제한](git-and-binary-analysis.md)을 참고하세요.

## Ned Agent의 터미널 명령

CMD와 PowerShell 명령은 실행 작업으로 처리합니다. **승인 요청**과 **프로젝트 파일 자동 승인** 모드에서는 셸·명령·작업 폴더를 보여 주고 승인받습니다.

**전체 권한** 모드에서는 일반 개발·빌드·테스트·로컬 HTTP 확인·조회·프로젝트 정리 명령(`npm`, `node`, `python`, `pytest`, `git`, `msbuild`, `curl`, `Invoke-WebRequest`, `reg query`, `reg export`, `sc query`, `powershell -File`, `Remove-Item -Recurse -Force dist\*` 등)을 팝업 없이 실행합니다. `manage_python_venv`(`freeze`/`install`/`uninstall`), `worktree_sandbox`(`discard`), 읽기 전용 또는 현재 대화 Mock 대상 `api_contract_test`도 호스트 권한 정책을 따라 **승인 요청**·**프로젝트 파일 자동 승인** 모드에서는 확인하고 **전체 권한** 모드에서는 자동 승인합니다. 반면 실제(비-Mock) 서버에 대한 상태 변경 `api_contract_test`(`POST`/`PUT`/`PATCH`/`DELETE`)와 사용자 MCP 호출(`user_mcp_call`)은 전체 권한 모드에서도 매 호출마다 명시적으로 확인하며, `api_contract_test`는 로컬 루프백·사내 사설 IP만 허용하고 모든 루프백 표기에서 Ned 내부 예약 포트를 차단합니다.

다만 아래처럼 PC·운영체제를 손상시키거나 권한 상승·난독화·원격 이력 파괴를 수반하는 치명적 명령은 **전체 권한** 모드에서도 명시적 승인창을 띄웁니다.

- 디스크·파티션·부팅 조작: `format`, `diskpart`, `Format-Volume`, `Clear-Disk`, `Initialize-Disk`, `Remove-Partition`, `bcdedit`, `cipher /w` 등
- 전원 제어: `shutdown`, `Restart-Computer`, `Stop-Computer`, `logoff`
- 시스템 레지스트리·서비스·방화벽·계정·권한 변경: `reg import`/`restore`/`load`/`unload`, `HKLM`/`HKCR`/`HKU` 및 자동 실행·정책 경로(`CurrentVersion\Run`, `Policies`, `Winlogon`, `Image File Execution Options`, `Environment`) 대상 `reg`·PowerShell 레지스트리 변경, `regedit /s`, `sc stop`/`delete`/`config`, `Stop-Service`/`Set-Service`, `netsh advfirewall`/`firewall` 변경 및 `winsock`/`int` reset, `net user`/`localgroup`, `icacls` 권한 부여·제거, `takeown`, `Set-Acl`, `Set-ExecutionPolicy`(`-Scope Process` 제외)
- 시스템 경로 변경: `C:\Windows`, `Program Files`, `ProgramData`, `%SystemRoot%` 등 OS 경로를 대상으로 하는 쓰기·삭제·리다이렉션
- 치명적 강제 재귀 삭제: 드라이브 루트(`C:\`), OS 시스템 경로, 사용자 프로필·AppData 루트(`C:\Users`, `%USERPROFILE%`, `%APPDATA%`), 현재 폴더·전체 루트(`.`,`..`,`*`,`/`)를 대상으로 하는 `Remove-Item -Recurse -Force`(축약 옵션 `-Rec -Fo` 포함), `rm -rf`, `rd /s` 등
- 파괴적 원격 Git 명령: `git push --force`, `git push -f`, `git push --force-with-lease`, `git push --mirror`, `git push --delete` 등
- UAC 권한 상승·난독화 실행·치명적 중첩 셸: `Start-Process -Verb RunAs`(`-Verb:RunAs`, `-v RunAs` 포함), `powershell`/`pwsh`의 `-EncodedCommand`/`-enc`/`-ec`/`-e`(`/` 접두사 포함), 치명적 명령을 감싼 `cmd /c`·`powershell -Command`·`Start-Process`·`iex`

명령은 Windows 사용자 권한으로 실행되며, 셸에서 바꾼 파일에는 Ned 파일 편집 도구의 스냅샷이 적용되지 않습니다. 대화에서 중지를 누르면 실행 중인 해당 대화의 셸 프로세스도 중지합니다.

## OpenViking 지식 저장·갱신·삭제

프로젝트·개인 지식에 새 메모를 저장·갱신하거나(`knowledge_remember`) 삭제할 때(`knowledge_forget`), **승인 요청**과 **프로젝트 파일 자동 승인** 모드에서는 승인창에서 내용을 확인합니다. **전체 권한** 모드에서는 팝업 없이 바로 저장·갱신·삭제합니다.
