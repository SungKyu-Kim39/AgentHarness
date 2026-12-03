# Ned 0.4.6

하위 에이전트 사용 시 `Thinking`·답변이 짧게 쪼개지던 ACP 스트리밍 단편화 수정, Windows 실행 시 매번 노출되던 `Invalid user setting file` (`terminal.shell` `with_arguments` 누락) 오류 해결 및 구형 설정 자동 이관, 그리고 Zed `1.31.0`·OpenCode `2.4.4`·Electron `45.6.0`·OpenViking `0.5.7`·Ghidra `12.2`·Temurin JDK `21.0.13.1+2`·agent-desktop `1.4.0`·Mermaid `12.4.1` 일괄 최신화를 반영한 Windows x64 정식 릴리스입니다.

사내망 반입 시 TGZ를 새 폴더에 푼 뒤 설치 EXE를 실행합니다. 업데이트하려면 Ned와 개인 Zed를 종료하고 기존 Ned 설치 경로를 선택하세요. 기존 설정에 남아 있던 구형 `terminal.shell` 항목은 첫 실행 시 자동으로 정상 형식으로 변환됩니다.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.6/docs/changes-0.4.6.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.6/docs/offline-setup.md)

설치 파일 61,120개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.4.5-rebuild2 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 91건이 통과했습니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/47024475568) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.4.6.md)
