# Ned 0.4.6 변경 사항

하위 에이전트 실행 시 Thinking·답변 스트리밍이 잘게 쪼개지던 문제와 Windows 시작 시 반복 노출되던 `Invalid user setting file` 오류를 수정하고, Zed를 포함한 주요 구성 요소를 최신 안정 버전으로 일괄 갱신했습니다.

## 주요 버그 수정

- **하위 에이전트 스트리밍 단편화(`Thinking` 분할) 해결**: Zed는 OpenCode 전용 `opencode/child-session-updates` 기능을 광고하지 않기 때문에, OpenCode ACP가 하위 에이전트의 스트리밍 업데이트를 부모 대화 스트림에 `_meta["opencode/child-session"]` 표식을 붙여 그대로 투영했습니다. 그 결과 서로 다른 `messageId`가 몇 단어마다 번갈아 끼어들며 Zed UI가 새 `Thinking` 블록을 반복 생성하는 문제가 발생했습니다. `distribution/ned/acp-filter.ts`의 `isChildSessionUpdate`를 추가해 `agent.ts` ACP 출력 경계에서 하위 세션 투영 `session/update`를 차단함으로써 부모 대화의 Thinking·답변 스트리밍이 끊기지 않고 연속 표시되도록 수정했습니다. 하위 에이전트 진행 상태는 기존과 동일하게 상태 관제 바(HUD)와 `ned_host_subagent_status` 도구로 확인할 수 있습니다.
- **Zed `Invalid user setting file` (`invalid value: map, expected map with a single key`) 오류 해결**: 기존 Ned가 Windows `settings.json`의 `terminal.shell`에 평면 2-키 객체(`{"program": "...", "args": [...]}`)를 기록해, Zed의 외부 태그 Rust 열거형 `Shell::WithArguments` 역직렬화가 매 실행마다 실패하던 문제를 수정했습니다. `zedTerminalShell`을 추가해 Zed 규격인 `{"with_arguments": {"program": "...", "args": [...]}}` 형식으로 기록하며, 기존 `0.4.5` 이하 설치본의 `%APPDATA%\Ned\editor\config\settings.json`에 남아 있는 구형 평면 `terminal.shell`도 첫 실행 시 사용자 터미널 선택(PowerShell/CMD)과 JSONC 주석을 보존한 채 자동 이관합니다. `validateManagedZedSettings`에도 `terminal.shell` 스키마 검사를 추가했습니다.

## 구성 요소 최신화 전수 조사 및 일괄 적용

모든 업그레이드 아티팩트는 빌드 시점에 정확한 버전·바이트 크기·SHA-256 해시·대응 소스·라이선스로 고정했으며, 직원 PC 폐쇄망에서 런타임 다운로드를 요구하지 않습니다.

| 구성 요소 | 이전 버전 | 0.4.6 적용 버전 | 비고 |
| --- | --- | --- | --- |
| **Zed 편집기** (소스 빌드) | `1.28.1` (Rust `1.97.0`) | **`1.31.0`** (`d62d34e`, Rust `1.100.0`) | 패치 앵커 25건 전수 검증, `Zed-GPL`/`Zed-Apache`/`Zed-Cargo.lock`/`Zed-third-party.md` 갱신 |
| **OpenCode ACP·CLI** | `2.2.6` (`dc2ffcf`) | **`2.4.4`** (`5b84793`) | ACP 소스 202개 파일 SHA-256 고정, `opencode-cli.exe` 2.4.4 교체 |
| **Electron 호스트 런타임** | `44.9.1` | **`45.6.0`** | `electron-runtime-lock.json` 신설, `electron_wer.dll` 설치 소유권 추가 및 `dxil.dll` 정리 유지 |
| **OpenViking 지식 서비스** | `0.5.5` | **`0.5.7`** | 필수 신규 의존성(`aiosqlite 0.22.1`, `SQLAlchemy 2.0.58`, `greenlet 3.5.6`) 추가, `litellm 1.103.10` 유지, `studio-assets-lock.json` 갱신 |
| **Ghidra / Temurin JDK** | `12.1.4` / `21.0.13+9` | **`12.2`** / **`21.0.13.1+2`** | Windows x64·대응 소스 4종 해시 고정, 오프라인 Java 네트워크 가드 유지 |
| **agent-desktop** | `1.2.0` (`2b0a733`) | **`1.4.0`** (`43d839c`) | Windows x64·Linux x64·대응 소스 및 manifest 해시 고정 |
| **Workspace Tools (Mermaid)** | `12.3.0` | **`12.4.1`** | `workspace-tools-lock.json`·`workspace-tools-node-lock.json` 갱신 (`ast-grep-py 0.51.3`, `bandit 1.9.4` 등 Python 9종은 이미 최신) |
| **호스트·빌드 패키지** | `esbuild 0.25.12` 등 | **`esbuild 0.28.2`**, `tsx 4.23.15`, `yaml 2.9.1`, `react 19.3.1`, `diff 8.0.4`, `prettier 3.10.1`, `playwright 1.65.2` | 호환 메이저 계열 유지 |

### 의도적으로 유지한 구성 요소

- **`litellm 1.103.10`**: `openviking 0.5.7` 메타데이터가 `litellm<1.103.11,>=1.103.10`을 엄격히 요구하므로 동일 버전을 유지합니다.
- **`tiktoken 0.14.0`, `clangd 23.1.0`, `ast-grep-py 0.51.3`, `bandit 1.9.4`**: 이미 최신 버전입니다.
- **`Astryx 0.7.16`, `REA 6.8.0`, 기본 MCP 런타임(`serena`/`git`/`duckdb`/`@playwright/mcp`)**: 검증된 오프라인 베이스라인과 메이저 호환성(`REA 7.0.0` 메이저 변경 분리)을 유지했습니다.
- **업데이트 보존**: `0.4.5-rebuild2`에서 제자리 업데이트할 때 기존 설정, 대화, OpenViking 지식, 글로벌 스킬, 권한 모드와 사용자 MCP 등록을 그대로 유지하며 구형 `terminal.shell`을 자동 교정합니다.

[OpenViking 0.5.7 업데이트 안내](openviking-0.5.7-update.md) · [검증 기록](validation-0.4.6.md)
