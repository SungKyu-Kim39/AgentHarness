# Ned 0.4.5 rebuild1 변경 사항

0.4.5 정식 릴리스의 사용자 MCP 관리 기능에 **로컬 stdio MCP 서버** 등록·실행 지원을 추가했습니다. 기존 Streamable HTTP 등록 정보(`user-mcp.enc.json`)와 0.4.5 편집기(`Ned-editor-0.4.5.exe`)를 그대로 유지합니다.

- **로컬 stdio MCP 서버 지원 (`distribution/user-mcp-stdio.ts`, `distribution/user-mcp.ts`)**: 트레이의 **사용자 MCP 관리**에서 연결 방식을 **로컬 실행 (stdio · Command / Arguments)** 으로 선택해 `Server name`, 명령 ID(`/mcp-<ID>`), `Command`, `Arguments`(한 줄에 인자 하나씩 또는 JSON 배열 `["-m", "my_mcp"]`), 선택 작업 폴더(절대 경로, 미지정 시 현재 프로젝트 폴더 사용·Ned 내부 데이터 폴더 차단), 선택 환경 변수(`KEY=VALUE`)를 설정할 수 있습니다.
- **프로세스 소유권·격리·비밀 보호**: 셸 해석 없이(`shell: false`) 직접 실행하며 Windows에서는 번들 Python Job Object 슈퍼바이저(`python-supervisor.py`)로 자식 프로세스 종료를 관리합니다. 부모 호스트 비밀 환경 변수와 `ELECTRON_RUN_AS_NODE` 상속을 차단하고, 서버가 요청하는 `sampling/createMessage`·`elicitation` 등은 JSON-RPC `-32601`로 거절합니다. 저장된 환경 변수 값은 `%APPDATA%\Ned\user-mcp.enc.json`에 암호화 보관하며 관리 창·승인 창에는 키 이름(`envKeys`)만 표시합니다. `Command`·`Arguments`·`cwd`가 변경되면 기존 환경 변수 재사용(`keepEnv`)을 거절합니다.
- **명시적 승인·계약 검증 유지**: 로컬 stdio MCP 도구 호출도 **전체 권한** 모드와 무관하게 매번 명시적 승인을 거치며, 승인 창에 `로컬 MCP (stdio)`·실행 명령·인자·작업 폴더·환경 변수 키·도구 인자를 표시합니다. 호출 직전 `tools/list` 계약 해시 변동 여부를 검사하고, 도구 카탈로그·출력의 비밀 환경 변수 값을 마스킹하며 모델 인자 유출도 차단합니다.
- **업데이트 보존**: 0.4.5에서 제자리 업데이트할 때 기존 설정, 대화, OpenViking 지식, 글로벌 스킬, 권한 모드와 기존 HTTP 사용자 MCP 등록을 그대로 유지합니다.

[사용자 스킬과 MCP 안내](extension-guide.md) · [0.4.5 변경 사항](changes-0.4.5.md) · [검증 기록](validation-0.4.5-rebuild1.md)
