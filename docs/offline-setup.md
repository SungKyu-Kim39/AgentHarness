# Ned 설치와 첫 실행

이 안내는 0.6.1 기준입니다. 핵심 기본 스킬 53개와 OpenViking 0.5.7, REA/Ghidra 12.2, Workspace Tools(AST·Bandit·Mermaid), 대화형 CLI·ACP 런처(`bin\ned.exe`) 등 관련 런타임을 단일 설치 EXE에 함께 포함하므로 사용자 PC에서 외부 인터넷 설치나 Git clone을 할 필요가 없습니다. 0.6.0부터 내장 Zed 편집기를 제거해 순수 로컬 AI 하네스로 동작하며, 개인 순정 Zed와 충돌 없이 함께 사용할 수 있습니다. 사내 PyPI 미러가 라우팅된 환경에서는 프로젝트 전용 `.venv` 패키지 설치를 선택적으로 사용할 수 있습니다.

지원 대상은 Windows 10 1903 이상·Windows 11 22H2 이상 x64입니다. 검증 범위는 [검증 기록](validation-0.6.1.md)을 참고하세요.

## 설치하고 설정하기

1. 전달받은 설치 파일(`Ned-0.6.1-win-x64.exe` 등 해당 버전 EXE)과 설정 파일(`agent-config.json`)을 같은 폴더에 둡니다.
2. 실행 중인 기존 Ned(`ned host stop`, 트레이 메뉴 종료, 이전 버전의 내장 Zed 포함)를 모두 종료한 뒤 설치 EXE를 실행합니다. 기본 위치는 `%LOCALAPPDATA%\Programs\Ned`이며, `D:\Programs\Ned` 같은 전용 폴더를 선택할 수 있습니다. 폴더와 상위 경로는 설치기가 자동으로 만듭니다. 일반 사용자 설치로 관리자 권한을 요구하지 않습니다.
3. 최초 설정을 확인·편집합니다. EXE 옆에 둔 `agent-config.json`이 있으면 설치기가 `%APPDATA%\Ned\config-import.json`으로 복사합니다. **설치 후 편집할 파일은 이 준비 사본입니다.** 전달받은 원본 JSON을 나중에 바꿔도 이미 복사한 내용은 갱신되지 않습니다. 설치 전에 원본 `agent-config.json`에 사내 LLM 모델 정보를 이미 채워 두었다면 바로 다음 단계로 진행하면 됩니다. 원본 파일이 없으면 기본 예제를 준비합니다.
4. 바탕화면이나 시작 메뉴에서 Ned를 실행합니다. 설정을 검증하고 암호화한 뒤 시스템 트레이에 상주하며 상태 관제 바(HUD)를 표시합니다. 이후 새 터미널에서 `ned` / `ned run`을 실행하거나, 개인 순정 Zed(`settings.json`에 `"agent_servers": { "Ned": { "command": "ned", "args": ["acp"] } }`) 또는 Orca(`opencode` · 명령 `ned`)에서 Ned를 연결해 작업을 시작합니다.

여러 LLM은 JSON의 `providers`, 임베딩 모델 한 개는 `openViking.embedding`, 선택적 사내 PyPI 설정은 `python`에 지정합니다. 패키지 조회와 wheel 다운로드는 `python.indexUrl`의 HTTPS 출처로 제한합니다. 사내 미러가 별도 파일 서버를 쓰면 해당 HTTPS 출처를 `python.wheelDownloadOrigins`에 추가합니다. 주소에는 호스트와 필요할 때 포트만 적습니다. 실제 서버 주소·키·모델 ID를 입력하고 끝 쉼표나 Markdown 코드 블록 표시는 넣지 마세요(메모장·PowerShell의 UTF-8 BOM은 자동 처리합니다). [모델 설정](model-controls.md)에 thinking 옵션과 대기 시간 설정도 설명했습니다.

알림 영역의 **OpenViking Studio 열기**로 번들 지식 관리 화면을 열 수 있습니다. [Studio 안내](openviking-studio.md), [요약 출력 한도 해결](compaction-troubleshooting.md), [새 스킬·MCP 추가 방법](extension-guide.md)도 함께 제공합니다.

기존 OpenViking 자료가 있으면 첫 실행에서 저장소 이름을 `ned`로 옮깁니다. 원본 백업과 재색인이 끝날 때까지 평소보다 오래 걸릴 수 있습니다. 폴더명을 직접 바꾸지 말고 [업데이트 안내](openviking-0.5.7-update.md)에 따라 상태를 확인하세요.

## 설정 파일이 사라져도 정상인 경우

`config-import.json`은 최초 가져오기용 평문 파일입니다. 검증과 암호화 저장에 성공하면 삭제하고 `settings.enc.json`을 남깁니다. 이후에는 암호화 파일을 직접 편집하지 않고 **Ned → 설정 JSON 가져와 적용 (자동 재시작)**으로 새 JSON을 가져옵니다.

가져오기에 성공하면 연결된 CLI/ACP 세션을 확인한 뒤 서비스와 호스트를 다시 실행합니다. 설치 폴더의 예제 JSON만 고쳐서는 저장 설정이 바뀌지 않습니다. [설정 복구 안내](configuration-recovery.md)에 파일별 역할과 오류 처리 절차가 있습니다.

이미 암호화 설정이 있으면 업데이트나 재설치 때 설치 EXE 옆 JSON으로 덮어쓰지 않습니다. 손상이나 복호화 실패도 자동 초기화하지 않습니다. 배포 폴더의 원본 JSON은 사용자가 관리하는 파일이므로 실제 키를 넣은 뒤 보관과 폐기를 관리해야 합니다. 지원 채팅이나 공개 저장소에는 키를 보내지 마세요.

## 설치 위치와 데이터 보관

설정·기록·지식은 `%APPDATA%\Ned`에 저장합니다. 업데이트는 등록된 설치 위치를 사용하고 사용자 자료는 보존합니다. 설치 드라이브를 바꿔도 데이터 폴더가 함께 이동하지는 않습니다.

제자리 업데이트는 Ned 설치기가 관리하는 최상위 항목만 교체합니다. 설치 폴더 최상위에 추가한 개인 파일은 유지합니다. `0.5.0` 이하 버전에서 `0.6.0`으로 업데이트하면 이전 내장 Zed(`resources/zed/`) 파일은 자동으로 제거되고 `%APPDATA%\Ned`의 사용자 데이터는 보존됩니다.

설치 대상은 전용 폴더여야 합니다. 드라이브 루트, 다른 파일이 든 폴더와 사용자 자료 폴더 내부는 거절합니다. 위치를 옮길 때는 기존 프로그램을 제거한 뒤 새 경로에 설치하세요. 제거기는 Ned가 배포한 항목만 제거하며, 설치 폴더 최상위에 추가한 개인 파일과 사용자 데이터는 보존합니다.

기존 L-Vibe 자료가 있으면 앱 종료를 확인한 뒤 Ned 폴더로 복사하고 원본은 보관합니다. 기존 Ned 설정은 덮어쓰지 않습니다. 최초 이관을 준비할 때만 `%LOCALAPPDATA%\Ned-Launcher`를 사용하며, 복사한 프로필의 암호화 키를 사용하기 위해 Ned 데이터 경로로 한 번 재실행합니다. 다른 Windows 사용자 계정에서 복호화하지 못한 설정을 자동 초기화하지 않습니다.

## 권한과 외부 편집기 연결

AI가 접근하는 프로젝트 범위는 CLI 실행 폴더(`cwd`) 또는 외부 ACP 클라이언트(순정 Zed·Orca)가 연 프로젝트 폴더로 제한합니다. AI 파일 수정은 제안과 권한 확인, 기준 내용 비교와 스냅샷을 거치며, 순정 Zed ACP 연결 시 저장하지 않은 버퍼 보호(`checkBuffer`)도 함께 동작합니다.

반복 승인은 **Ned → 권한**에서 조절합니다. **전체 권한**은 지원하는 파일 수정·빌드·지식·데스크톱 도구의 승인창을 생략하며, **프로젝트 파일 자동 승인**과 **승인 요청**도 선택할 수 있습니다. 승인창의 **현재 대화·프로젝트 자동 승인**으로 같은 대화의 후속 수정을 잠시 허용할 수도 있습니다. [권한 안내](approval-modes.md)에서 차이를 확인하세요.

## 시작과 종료

- **직접 실행(`Ned.exe`)**: 준비 단계를 거쳐 알림 영역에 상주하고 상태 관제 바(HUD)를 표시합니다. 트레이 메뉴의 **Ned 종료** 또는 터미널의 `ned host stop`으로 종료할 수 있습니다.
- **CLI/ACP 자동 기동**: 터미널이나 순정 Zed·Orca가 `ned` / `ned acp`를 실행하면 `Ned.exe --ned-background`가 자동 기동되며, 모든 클라이언트 연결이 닫히고 30초 유예 후 OpenCode·OpenViking과 함께 자동 종료됩니다.
- 개인 순정 Zed와 충돌 없이 동시 실행할 수 있으며, 트레이 메뉴의 **Zed 외부 에이전트(ACP) 설정 복사**로 순정 Zed `settings.json` 스니펫을 바로 복사할 수 있습니다.

기본 스킬 53종은 Ned가 설치 파일에서 직접 읽습니다. OpenViking은 백그라운드에서 시작하며 프로젝트 지식을 색인하고 검색합니다. 사용자 스킬은 `%APPDATA%\Ned\skills\<스킬-ID>\SKILL.md`(모든 프로젝트 공통) 또는 프로젝트 폴더 안 `.ned\skills\<스킬-ID>\SKILL.md`(해당 프로젝트 전용)에 저장하며 Ned를 재시작하지 않아도 바로 반영됩니다.

설치 시 `$INSTDIR\bin\ned.exe`가 사용자 `PATH`에 자동 등록되므로, 최초 설정을 마친 뒤 새 터미널에서 `ned` 또는 `ned run`을 바로 실행할 수 있습니다. [글로벌 스킬 등록 예시](extension-guide.md#사용자-글로벌-스킬-등록)

시작과 지식 서비스 오류는 [Windows 진단 안내](windows-diagnostics.md)를 참고하세요. 파일명과 배포 경로는 ASCII를 사용하며 한국어 UI와 문서 내용은 유지합니다.

## 스킬·터미널·설계 검토

기본 스킬은 Astryx, EGM 7종(명시적 호출 전용), 검증·원전 조사·C++ 불변식과 핵심 개발·데이터·다이어그램 스킬을 포함한 53종입니다. UI를 새로 만드는 경우에는 [Astryx 오프라인 시작 프로젝트](astryx.md)를 사용할 수 있습니다.

Ned Agent에 프로젝트의 명령을 실행하도록 요청하면 승인 설정에 따라 `cmd` 또는 `powershell`로 실행하며, 출력과 종료 코드를 반환하고 실행 중 중지할 수 있습니다. [권한 안내](approval-modes.md#ned-agent의-터미널-명령)

EGM 설계·검토는 Ned Agent에 `egm-draft`, `egm-review` 등 필요한 워크플로를 명시적으로 요청합니다.
[CLI · Zed · Orca 안내](cli-guide.md), [사용자 스킬·MCP 등록](extension-guide.md), [EGM 안내](egm.md), [전체 53종 안내](bundled-skills.md), [자연어 자동 도구 연결 가이드](ned-auto-routing-guide.md), [버전 변경 사항](changes-0.6.1.md)을 제공합니다.

[프로젝트·개인 공통 지식](knowledge-notes.md) · [권한 설정](approval-modes.md)
