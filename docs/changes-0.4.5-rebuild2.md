# Ned 0.4.5 rebuild2 변경 사항

0.4.5 rebuild1의 플로팅 **상태 관제 바(HUD)**가 여러 프로젝트를 동시에 열었을 때 마지막에 연 세션 1개만 표시하고 `하위`/`변경`/`훅` 정보가 고정되던 문제를 수정했습니다. 0.4.5 편집기(`Ned-editor-0.4.5.exe`)와 로컬 stdio MCP 지원을 그대로 유지합니다.

- **멀티 프로젝트·세션별 관제 표시 (`distribution/ned/hud-state.ts`, `distribution/ned/hud-window.ts`, `distribution/native-control.ts`)**: 연결된 모든 세션(`attachedProjects`)을 안정적인 순서로 행마다 표시합니다. 프로젝트 2개 이상을 동시에 실행하면 창 높이가 작업 표시줄 위로 자동 확장(최대 4행 표시, 초과 시 스크롤)되며, 각 행에 프로젝트명, 대화 모드(`Build`/`Plan`/`REA`), 모델 상태·경과 시간, 컨텍스트 점유율(%), 세션별 하위 에이전트 수, 변경 파일 수, 훅 상태를 독립 표시합니다.
- **세션 수 vs 하위 에이전트 수 구분 및 즉시 반영 (`distribution/subagents.ts`, `distribution/native-control.ts`)**: 상단 배지에 동시 연결·실행 중인 메인 세션 수(`세션 N · 실행 M`)를 표시해 `하위`(`spawn_subagent` 자식 작업 수)와 혼동되지 않게 분리했습니다. `Subagents`에 `summaryByParent()`와 상태 변경 콜백을 추가해 하위 작업 상태가 즉시 관제 바에 반영됩니다.
- **변경 파일 집계 누락·고정 버그 수정 (`distribution/host-tools.ts`, `distribution/ned/hud-state.ts`)**: 마지막에 연 세션 1개만 조회해 다른 세션의 편집이 `변경 0`으로 보이던 문제를 고쳐 세션별 변경 수와 전체 합계를 모두 정확히 집계합니다. `propose_edit`·`patch_file`·`delete_file` 외에 `worktree_sandbox(apply)`, `spec_workflow(init)`, `ast_search(apply)`, `diagram_generate` 파일 쓰기도 해당 세션의 변경 수에 반영합니다.
- **Post-Edit 훅 상태 구분 (`distribution/post-edit-hooks.ts`, `distribution/ned/hud-state.ts`)**: 프로젝트별 `.ned/hooks.json` 존재 여부를 비동기로 확인해 미설정(`미설정`), 설정됨·미실행(`대기`), 실행 결과(`통과`/`실패`/`건너뜀`)를 구분 표시합니다. 훅 알림에 `session` ID를 포함해 같은 프로젝트의 다른 세션에 결과가 섞이지 않도록 격리했습니다.
- **업데이트 보존**: 0.4.5 rebuild1에서 제자리 업데이트할 때 기존 설정, 대화, OpenViking 지식, 글로벌 스킬, 권한 모드와 HTTP/stdio 사용자 MCP 등록을 그대로 유지합니다.

[0.4.5 rebuild1 변경 사항](changes-0.4.5-rebuild1.md) · [0.4.5 변경 사항](changes-0.4.5.md) · [검증 기록](validation-0.4.5-rebuild2.md)
