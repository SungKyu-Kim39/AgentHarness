# Ned 0.4.5 rebuild2

0.4.5 rebuild1의 **상태 관제 바(HUD)**가 여러 프로젝트를 동시에 실행할 때 마지막 세션 1개만 표시하고 `하위`·`변경`·`훅` 지표가 고정되던 문제를 수정한 Windows x64 릴리스입니다.

- 연결된 모든 프로젝트/세션을 행별로 동시 표시하고, 세션 수에 따라 관제 바 높이를 작업 표시줄 위로 자동 조절합니다.
- 메인 세션 수(`세션 N · 실행 M`)와 하위 에이전트(`spawn_subagent`) 수를 구분 표시하고, `worktree_sandbox(apply)`·`spec_workflow(init)`·`ast_search(apply)`·`diagram_generate`를 포함한 변경 파일 수와 프로젝트별 `.ned/hooks.json` 상태(`미설정`/`대기`/`통과`/`실패`)를 정확히 반영합니다.

사내망 반입 시 TGZ를 새 폴더에 푼 뒤 설치 EXE를 실행합니다. 업데이트하려면 Ned와 개인 Zed를 종료하고 기존 Ned 설치 경로를 선택하세요.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.5-rebuild2/docs/changes-0.4.5-rebuild2.md) · [사용자 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.5-rebuild2/docs/ned-user-guide.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.5-rebuild2/docs/offline-setup.md)

<!-- windows-verification -->
