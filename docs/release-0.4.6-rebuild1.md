# Ned 0.4.6 rebuild1

`0.4.6` 배포 후 확인된 지식 노트 구본 덮어쓰기 경합, 하위 에이전트 중지 후 부모 재개 및 완료 2회 중복 전달, ACP `SseError` 내부 오류, 문맥 한도 초과 HTTP 400 시 자동 압축·수동 `/compact` 축소 재시도 미작동 문제를 일괄 수정하고, 실제 OpenCode `2.4.4` 엔진 통합 검사를 Windows 릴리스 검증 묶음에 필수 편입한 Windows x64 정식 릴리스입니다.

사내망 반입 시 TGZ를 새 폴더에 푼 뒤 설치 EXE를 실행합니다. 업데이트하려면 Ned와 개인 Zed를 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정·대화·지식·글로벌 스킬과 사용자 MCP 등록은 그대로 유지됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.6-rebuild1/docs/changes-0.4.6-rebuild1.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.6-rebuild1/docs/offline-setup.md)

설치 파일 61,123개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.4.6 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 99건이 통과했습니다. 직원 PC의 Windows 10·11 GUI와 실제 사내 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/47050946450) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.4.6-rebuild1.md)
