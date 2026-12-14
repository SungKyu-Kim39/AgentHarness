# Ned 0.6.0 변경 사항

Ned `0.6.0`은 내장 Zed 편집기(`Ned-editor.exe`)를 완전히 덜어내고, **Ned를 순수 로컬 AI 하네스(트레이 호스트 + 네이티브 CLI + ACP 서버)**로 전환한 메이저 업데이트입니다.

기존 Ned가 제공하던 사내 LLM 암호화·라우팅, 자동 스킬 50종, 문맥 초과 자동 압축 복구, OpenViking 0.5.7 지식·개인 기억·Studio, 개발 MCP 4종(Serena·Git·Playwright·DuckDB), Workspace Tools, 사용자 MCP 관리, 고위험 셸·경로 보안 경계, 상태 관제 바(HUD)는 **100% 그대로 유지**하면서, 사용자가 원하는 편집기(순정 Zed·Orca·VS Code 등)나 터미널과 자유롭게 조합해 쓸 수 있습니다.

## 주요 변경 사항

### 1. 내장 Zed 편집기 완전 제거 및 개인 Zed 충돌 해소
- 설치본에서 `resources/zed/`(`Ned-editor.exe` 약 270 MB), Zed 패치·브랜딩·잠금·GPL 소스 아카이브를 모두 제거해 설치 파일과 오프라인 반입 TGZ를 경량화했습니다.
- 호스트 기동 시 기존 개인 Zed 실행을 막던 충돌 검사(`checkExternalZedConflict`)를 제거했습니다. 이제 **개인 순정 Zed를 실행한 상태에서 Ned 호스트와 `ned acp`를 동시에 자유롭게 사용**할 수 있습니다.
- `0.5.0-rebuild4` 등 이전 버전에서 제자리 업데이트하면 기존 설치 폴더의 `resources/zed/`는 자동으로 깔끔하게 정리되며, 암호화 모델 설정(`settings.enc.json`), 권한 모드, 대화 이력, OpenViking 지식·개인 기억, 사용자 글로벌 스킬, 사용자 MCP 등록은 그대로 보존됩니다.

### 2. 순수 로컬 AI 하네스 트레이 호스트 수명 관리 (`HostLifecycle`)
- **직접 실행 (`Ned.exe` 바탕화면/시작 메뉴)**:
  - Zed 대신 **트레이 상주 모드**로 실행되고, 시작 완료와 함께 **상태 관제 바(HUD)**를 띄워 하네스 준비 상태를 즉시 확인할 수 있습니다.
  - 연결된 CLI/ACP 클라이언트가 0개여도 자동 종료되지 않고 엔진을 예열 상태로 유지하며, 트레이 아이콘 더블클릭이나 `Ned.exe` 재실행 시 상태 관제 바를 다시 표시합니다.
  - 트레이 메뉴에 **`Ned 종료`** 항목을 직접 제공해 언제든 안전하게 호스트를 종료할 수 있습니다(실행 중인 CLI/ACP 세션이 있으면 확인 창 표시).
- **자동 백그라운드 기동 (`ned` CLI / `ned acp` / Orca)**:
  - `Ned.exe --ned-background`로 기동되면 기존처럼 마지막 CLI/ACP 연결 종료 후 30초 유예 뒤 자동 종료됩니다. 실행 중 `Ned.exe` 바로가기를 클릭하면 트레이 상주 모드로 승격됩니다.
- **트레이 편의 기능**:
  - **`Zed 외부 에이전트(ACP) 설정 복사`** 메뉴를 추가해 순정 Zed `settings.json`에 붙여넣을 `agent_servers` 설정 스니펫을 한 번에 복사할 수 있습니다.

### 3. 외부 편집기(순정 Zed) · Orca ACP 연동 고도화
- `ned acp` 연결을 `clientKind: 'acp'` / `origin: 'acp'`로 구분해, 상태 관제 바(HUD)에서 외부 Zed·Orca 채팅 세션은 **`ACP` 배지**, 터미널 `ned`/`ned run` 세션은 **`CLI` 배지**로 한눈에 구별됩니다.
- 단일 `ned acp` 프로세스에서 여러 프로젝트 디렉터리의 세션을 열 때 각 세션이 실제 요청된 프로젝트 경로에 정확히 바인딩되도록 개선했습니다.
- 순정 Zed가 `fs.readTextFile` 기능을 지원하는 경우 Ned 호스트의 실시간 미저장 버퍼 보호(`checkBuffer`)도 외부 ACP 연결을 통해 그대로 동작합니다.
- `0.5.0 rebuild4`에 포함된 Orca 오케스트레이터(`orchestration`·`orca-cli` 화이트리스트 스킬, `OPENCODE_CONFIG_DIR/AGENTS.md`, 세션별 `ORCA_*` 환경 격리)와 터미널 도구(`run_terminal` / `terminal_status` / `stop_terminal`) 교착·잠금 해소가 모두 포함됩니다.

## 순정 Zed에 Ned 연결하기
순정 Zed의 설정 파일(`settings.json`)에 아래 항목을 추가하면 Zed 에이전트 패널에서 **Ned**를 바로 선택해 사용할 수 있습니다.

```json
{
  "agent_servers": {
    "Ned": {
      "command": "ned",
      "args": ["acp"]
    }
  }
}
```

## 업그레이드 및 보존
- 업데이트 전 실행 중인 이전 버전의 내장 Zed, 열려 있는 Ned CLI/ACP 세션(`ned host stop`), 시스템 트레이의 Ned를 모두 종료한 뒤 `Ned-0.6.0-win-x64.exe`를 실행하세요.
- `0.5.0-rebuild4`에서 제자리 업데이트 시 기존 `resources/zed/`는 자동 제거되고, `%APPDATA%\Ned`의 암호화 설정·권한·대화·OpenViking 지식·기억·글로벌 스킬·사용자 MCP 등록과 설치 폴더 내 개인 파일은 모두 보존됩니다.
