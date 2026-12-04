# Ned 0.4.6 rebuild2 검증

`0.4.6-rebuild1` 이후 설치본에 포함되는 사용자 통합 안내서([ned-user-guide.md](ned-user-guide.md))의 기본 스킬 사전 50종·개발 MCP 4종 1:1 동기화, 전체 사용자 문서 및 런타임 메시지(`src/main/mcp-extensions.ts`)의 `직원` → `사용자` 및 일반 `Qwen` → `사내 LLM 모델` 용어 통일, 사용자 설치 안내의 EXE + `agent-config.json` 2파일 절차 단순화, 그리고 문서-카탈로그 자동 정합성 검증 강화(`scripts/verify-current-docs.mjs`)를 반영했습니다.

Linux 환경에서 TypeScript 타입 검사(`npm run typecheck`), 스킬 번들 무결성(`npm run skills:verify`, 50종), 강화된 문서-카탈로그 1:1 대조 및 링크·앵커 검증(`node scripts/verify-current-docs.mjs`), `git diff --check`를 통과했습니다.

`0.4.6-rebuild2`는 Zed `1.31.0` 편집기(`Ned-editor-0.4.6.exe`, Actions 실행 `47010521839`)를 그대로 재사용하고 최신 사용자 안내 문서와 갱신된 호스트 런타임으로 설치 EXE와 오프라인 TGZ를 새로 만듭니다. 새 설치, `0.4.6-rebuild1`에서의 제자리 업데이트, 사용자 설정·글로벌 스킬·지식·MCP 등록 보존, 그리고 실제 `opencode-cli.exe` `2.4.4`를 연결한 하위 에이전트·ACP 재로딩·문맥 초과 압축 복구를 포함한 설치본 대상 검사를 Windows Server 2022에서 수행합니다. 사용자 PC의 Windows 10·11 실제 GUI 화면과 사내 LLM 모델 서버·외부망 차단 환경의 최종 확인은 현장 확인 범위입니다.

## 설치 파일과 Windows 결과

제품 소스는 `1b21c932bb85d1fb1ea289b6e4f30f54ce8703f0`입니다. Windows Server에 최종 EXE를 새로 설치해 99건 중 99건 통과, 0건 제외, 실패 0건을 확인했습니다. 0.4.6-rebuild1에서 제자리 업데이트해 사용자 스킬 원본과 참조 문서의 SHA-256이 유지됐고 제거한 등록·복구 리소스가 설치 폴더에 남지 않았습니다.

설치 EXE는 1516574435 bytes, SHA-256 `dd4f80b2cad02fbbf97b248e5ca214c530ca0694446edbea7e35ed505dac79c3`입니다. 준비본과 추출본의 61124개 파일을 모두 대조했습니다.

[실행 결과](../downloads/Ned-0.4.6-rebuild2-windows-offline-smoke.json) · [설치 감사](../downloads/Ned-0.4.6-rebuild2-installer-audit.json) · [반입 TGZ](../downloads/README.md)
