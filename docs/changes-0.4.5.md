# Ned 0.4.5 변경 사항

사내 멀티모델 활용성과 바이브 코딩 피드백 루프를 강화하고, 비핵심·중복 스킬과 DRM 환경과 맞지 않는 내장 문서 도구·중복 브라우저 백엔드를 정리했습니다.

- **역할별 멀티모델 라우팅**: `agent-config.json`에 `compaction.model`과 `subagents.roles`(`research` / `worker` / `goldfish`) 설정을 추가했습니다. 대화 요약 요청과 길이 재시도는 지정된 요약 모델로 라우팅되며 `disableQwenThinking`도 실제 라우팅된 모델 ID 기준으로 판정해 GLM-5.3과 Qwen3.8-Flash-Next 혼용 시 충돌을 피합니다. 하위 에이전트는 역할별 지정 모델을 우선 사용하고 미지정 시 부모 모델을 그대로 상속합니다. (`openViking.vlm`은 기존 지원 유지)
- **프로젝트별 Post-Edit 자동 검증 훅 (`.ned/hooks.json`)**: 프로젝트 루트의 `.ned/hooks.json`에 확장자별 검증 명령(`pytest`, `tsc`, `ruff` 등)을 선언해 두면 `propose_edit`·`patch_file`·`delete_file` 적용 직후 자동 실행하고, 실패 로그만 민감 정보 마스킹·4,000자 절단 후 에이전트에 피드백합니다(파일 수정은 되돌리지 않음). 최초 실행 또는 `.ned/hooks.json` SHA-256 변경 시에는 **전체 권한** 모드에서도 항상 명시적 사용자 승인을 거치며, 동시 편집 시 중복 승인 창을 방지하고 트레이의 **모든 자동 승인 해제** 선택 시 훅 신뢰 해시도 함께 초기화합니다.
- **컨텍스트 점유율·작업 상태 미니 관제 바 (Electron 플로팅 HUD)**: Ned 트레이 메뉴에 `상태 관제 바 표시` 토글을 추가했습니다. 격리된 Electron 세션·CSP nonce·sandboxed preload 기반의 경량 플로팅 창에서 현재 대화 모드(`Build`/`Plan`/`REA`), 권한 모드, 모델 서버 대기·생성·요약 경과 시간, 컨텍스트 점유율(`prompt_tokens / limit.context`, 요약 완료 시 자동 초기화 및 하위 에이전트 토큰 오염 차단), 실행·대기 중인 하위 에이전트 수, 변경 파일 수, 최근 훅 상태, OpenViking 기억 상태를 상시 확인할 수 있습니다.
- **비핵심·중복 번들 스킬 정리 (`79종 → 50종`)**: 게임 개발 9종, 마케팅·카피라이팅 5종, `korean-office-docs` 1종, 중복 코드리뷰·디버깅·프론트엔드 14종 등 29종을 정리해 실무 핵심 스킬 50종으로 축소하고 자동 라우팅 노이즈를 줄였습니다.
- **방법론 우선순위 명확화 (Aegis / Conductor / EGM)**: 기본 방법론은 Aegis를 사용하며, 프로젝트에 `conductor/index.md` 또는 `conductor/tracks.md`가 초기화되어 있으면 Aegis를 사용하지 않고 Conductor를 기본 방법론으로 적용합니다. EGM(`egm-*` 7종)은 자동 라우팅에서 제외하고 사용자가 명시적으로 호출한 경우에만 사용합니다.
- **중복 브라우저 MCP 통합 및 내장 문서 도구 제거**: `browser_check`를 Playwright 단일 백엔드로 통합하고 `chrome-devtools`·`performance` 옵션을 제거했습니다. 사내 문서 대부분이 DRM 보호 대상인 환경을 반영해 내장 Office/HWP/PDF `document_read`·`document_write` 도구와 `office-worker.py`·`kordoc-worker.mjs`를 제거했으며, 사내 문서는 별도 사내 사용자 MCP(`/mcp-<명령 ID>`)를 통해 처리하도록 안내합니다.
- **업데이트 보존**: `0.4.4-rebuild1`에서 제자리 업데이트할 때 기존 설정, 대화, OpenViking 지식, 글로벌 스킬, 권한 모드와 사용자 MCP 등록을 그대로 유지합니다.

[역할별 모델 제어](model-controls.md) · [하위 에이전트 안내](subagents.md) · [핵심 기본 스킬 50종](bundled-skills.md) · [검증 기록](validation-0.4.5.md)
