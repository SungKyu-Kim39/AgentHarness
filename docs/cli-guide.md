# Ned CLI · 외부 편집기(Zed · Orca) 연결 안내

Ned `0.6.0`은 내장 Zed 편집기를 제거하고 **순수 로컬 AI 하네스(트레이 호스트 + 네이티브 CLI + ACP 서버)**로 동작합니다. Windows 터미널(Windows Terminal, PowerShell, CMD), 개인 **순정 Zed**, **Orca** 오케스트레이터 등 원하는 클라이언트에서 `ned` 명령어로 동일한 AI 작업 환경을 사용할 수 있습니다.

CLI와 외부 ACP 클라이언트에서도 Ned가 제공하는 모든 핵심 기능과 보안 경계는 동일하게 유지됩니다.
- Windows DPAPI로 암호화된 사내 LLM 모델 설정(`settings.enc.json`)
- `ModelGateway` 자동 스킬 50종 라우팅 및 문맥 한도 초과(HTTP 400) 자동 압축 복구
- OpenViking `0.5.7` 지식 검색·개인 기억 회상 및 6턴 자동 추출
- 개발 MCP 4종(Serena·Git·Playwright·DuckDB Local), Workspace Tools, 사용자 MCP(`/mcp-<id>`) 및 사용자 스킬(`/skill-<id>`)
- 보호 경로 차단, 작업 폴더(worktree) 외부 쓰기 차단, 고위험 셸 명령 명시적 승인 가드, 완전 오프라인 동작

---

## 1. 설치 및 실행 확인

Ned `0.6.0` 설치 EXE를 실행하면 설치 폴더의 `bin\ned.exe`가 설치되고, 현재 사용자의 `PATH`(`HKCU\Environment\Path`)에 자동으로 등록됩니다. 설치 후 **새 터미널 창**을 열어 버전을 확인합니다.

```powershell
ned --version
ned --help
```

> 기존에 긴 사용자 `PATH`가 등록된 PC에서도 1024자 잘림 없이 안전하게 추가되며, Ned를 제거하면 `$INSTDIR\bin` 항목만 정밀하게 정리됩니다.

### 최초 사용 전 필수 조건
CLI와 ACP 클라이언트는 백그라운드에서 `Ned.exe --ned-background` 호스트를 자동 기동해 암호화된 모델 설정을 복호화합니다. 아직 사내 LLM 설정을 등록하지 않은 PC라면, 바탕화면이나 시작 메뉴에서 **Ned 앱을 한 번 실행해 `agent-config.json` 적용을 완료한 뒤** `ned` CLI 또는 외부 편집기를 연결하세요.

---

## 2. 기본 사용법

### 대화형 TUI 실행
```powershell
# 현재 폴더에서 대화형 Ned TUI 시작
ned

# 특정 프로젝트 폴더를 지정해 시작
ned D:\work\my-project
ned -C D:\work\my-project

# 직전 대화 이어쓰기 / 특정 세션 ID 이어쓰기
ned -c
ned -s <session-id>

# 초기 프롬프트와 함께 시작
ned --prompt "src/auth.ts의 토큰 만료 처리를 점검해줘"
```

TUI 화면에서 `/`를 입력하면 `/compact`와 함께 현재 프로젝트·글로벌에 등록된 `/skill-<id>`와 `/mcp-<id>` 명령도 자동완성 목록에 나타납니다. 생성 도중 `Ctrl+C`를 누르면 배치 프롬프트 간섭 없이 현재 턴만 깔끔하게 중지됩니다.

### 비대화형 단발 실행 (`ned run`)
스크립트나 자동화 파이프라인에서 1턴만 실행하고 표준 출력으로 결과를 받을 때 사용합니다.

```powershell
ned run "이 저장소의 빌드 구성을 요약해줘"
ned run -C D:\work\my-project --read-only --non-interactive "보안 취약점을 점검해줘"
ned run --format json "테스트 실패 원인을 JSON으로 정리해줘"
ned run -f docs/spec.md "이 명세 기준으로 누락된 예외 처리를 찾아줘"
```

### 순정 Zed 외부 에이전트(ACP) 연결
Ned `0.6.0`은 개인 순정 Zed와 충돌하지 않으며, 순정 Zed의 `settings.json`에 `ned acp`를 등록하면 Zed 에이전트 패널에서 Ned를 바로 사용할 수 있습니다. (트레이 메뉴의 **Zed 외부 에이전트(ACP) 설정 복사**를 누르면 아래 설정이 클립보드에 복사됩니다.)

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

### 트레이 호스트 상태 확인 및 종료 (`ned host`)
- 바탕화면·시작 메뉴에서 `Ned.exe`를 직접 실행하면 **트레이 상주 모드**로 부팅하고 상태 관제 바(HUD)를 자동으로 표시합니다. 트레이 메뉴의 **Ned 종료** 또는 `ned host stop`으로 종료하기 전까지 엔진을 예열 상태로 유지합니다.
- 터미널이나 Zed·Orca가 `ned` / `ned acp`를 실행해 호스트를 자동 기동한 경우에는 모든 클라이언트 연결이 끊기고 **30초 유예 후 자동으로 종료**됩니다.

```powershell
# 호스트 모드(트레이 상주/백그라운드), 연결된 CLI/ACP 클라이언트 수, OpenViking 상태 확인
ned host status

# 활성 CLI/ACP 연결이 없을 때 즉시 호스트 종료 (강제 종료: --force)
ned host stop
```

---

## 3. CLI 전용 제어 옵션

| 옵션 | 설명 |
| --- | --- |
| `-C, --cwd <dir>` | 작업 디렉터리(프로젝트 또는 Git worktree)를 명시적으로 지정합니다. |
| `--permission <ask\|edits\|full>` | **이 CLI 세션에만** 권한 모드를 임시 적용합니다. 전역 영구 설정이나 Zed GUI 권한은 변경하지 않습니다. |
| `--read-only` | 파일 수정·삭제, 터미널 실행, 빌드, Git 쓰기, 데스크톱 제어, 지식 쓰기, 사용자 MCP 호출을 호스트 진입 시점에서 차단합니다. |
| `--no-subagents` | 이 CLI 세션에서 `spawn_subagent` 호출을 비활성화합니다(Orca 등 외부 오케스트레이터와 이중 위임 방지). |
| `--no-memory` | 이 CLI 세션의 OpenViking 자동 기억 회상과 6턴 자동 추출을 모두 제외합니다. |
| `--non-interactive` | 승인 팝업, 환경 선택창, 질문 폼(`question`)이 필요한 상황에서 대기하지 않고 즉시 자동 거절·취소합니다. |
| `--no-tray` | 헤드리스 호스트를 자동 기동할 때 시스템 트레이 아이콘을 숨깁니다. |

### 권한과 안전 경계
- 사용자가 터미널에서 `ned`를 실행한 디렉터리(`cwd`)는 보호 경로(`%APPDATA%\Ned`, `.ssh`, `.aws`, 드라이브 루트 등)가 아닌 한 해당 CLI 세션 동안만 임시 프로젝트로 허용됩니다. `approved-projects.json`에는 저장되지 않으며 터미널이 닫히면 즉시 해제됩니다.
- `--permission full` 모드에서도 **고위험 셸 명령 가드**와 **작업 폴더 외부 쓰기 차단**은 그대로 유지됩니다.
- 시스템 트레이에서 **모든 자동 승인 해제 · 승인 요청으로 전환**을 클릭하면 실행 중인 모든 CLI 세션의 `--permission full`/`edits` 오버라이드도 즉시 `ask`로 강등됩니다.

---

## 4. Orca 멀티 에이전트 오케스트레이터 병렬 연동

Orca ADE에서 새 에이전트를 추가할 때 에이전트 유형을 **`opencode`** 로 선택하고 실행 명령을 **`ned`** (또는 옵션 포함 명령)로 지정할 수 있습니다.

- **모델 목록 자동 조회**:
  - Orca 터미널 모드는 `ned models`를 호출해 설정된 사내 LLM 모델(`providerID/id`) 목록을 읽어옵니다.
  - Orca 채팅(ACP) 모드는 `ned acp`로 ACP 서버를 열어 GUI 승인 팝업 없이 세션 모델 목록(`configOptions`)을 조회합니다.
  - 모델이나 에이전트 모드를 지정해 실행할 때는 `ned --model <provider/model>` 또는 `ned mini --model <provider/model>`을 지원합니다.
- **역할별 권장 명령**:
  - **구현 워커 (격리 worktree 전용, 이중 위임·기억 오염 방지)**
    ```text
    ned --permission full --no-subagents --no-memory
    ```
  - **무인 자동화 구현 워커 (승인·질문 대기 없이 실패-안전 종료)**
    ```text
    ned --permission full --no-subagents --no-memory --non-interactive
    ```
  - **읽기 전용 코드·보안 리뷰어**
    ```text
    ned --read-only --no-subagents --no-memory
    ```
  - **일반 대화형 개발 터미널 (개인 기억·Subagent 모두 활용)**
    ```text
    ned
    ```

### 추가 하위 명령 (`ned models`, `ned acp`, `ned mini`)
```powershell
# 설정된 사내 LLM 모델 목록 출력 (Orca/OpenCode 호환)
ned models
ned models --verbose

# 경량 대화형 인터페이스 (--model / --agent 지정)
ned mini --model <provider/model> --agent plan

# ACP(Agent Client Protocol) 서버 시작 (Orca 채팅 호환)
ned acp
```

### 병렬 실행 시 격리 구조
- **세션·경로 격리**: 각 `ned` 프로세스는 고유 암호 토큰(`X-Ned-Client-Token`)을 가진 로컬 `CliRelay`를 통해 호스트에 연결됩니다. `GET /api/location`, `GET /api/session`, `POST /api/session`, `POST /api/session/:id/fork`가 모두 해당 터미널의 `cwd` 범위로 강제되어 다른 worktree의 세션에 접근할 수 없습니다.
- **병렬 파일 편집 안전성**: `HostTools`의 파일 편집 잠금과 승인 상태가 세션·프로젝트 단위로 분리되어 있어, 터미널 B의 도구 실행이나 취소가 터미널 A의 파일 수정을 방해하지 않습니다.
- **상태 관제 바(HUD)**: 트레이의 **상태 관제 바 표시**를 열면 Zed 세션과 병렬 실행 중인 모든 CLI 세션(`CLI` 배지 표시)의 모델 대기/생성 시간, 컨텍스트 점유율, Subagent, 수정 파일, Hook 상태를 한눈에 확인할 수 있습니다.
- **Orca 오케스트레이터 연동 (`0.5.0 rebuild4`+)**: Orca가 기동한 세션(`ORCA_*` 환경 감지)에서는 `%USERPROFILE%\.agents\skills` 안의 `orchestration`·`orca-cli` 두 스킬만 자동으로 로드되고 `/orchestration` 슬래시 명령과 `OPENCODE_CONFIG_DIR/AGENTS.md` 상시 지침이 함께 전달됩니다. 해당 세션의 `ORCA_*` 식별 변수와 Orca CLI 실행 경로는 호출한 세션의 `run_terminal`에만 격리 주입되어 Zed GUI나 다른 터미널 세션과 섞이지 않습니다.
