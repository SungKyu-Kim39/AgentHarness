# Ned 0.4.4 rebuild1

0.4.4 교차 검토에서 식별된 P1 2건(`api_contract_test` IP 기반 내부 포트·사내 경계 및 실제 서버 변경성 요청 명시 승인, 전체 권한 셸 가드의 `reg import`·PowerShell `-e` 감지)과 P2 4건(OpenViking 404 커밋 복구, ACP `bind` 소유권 경쟁, 문서·다이어그램 승인 대기 중 타 프로젝트 편집 차단, NSIS 제거기 설치 표식 검증)을 보완한 Windows x64 보수 빌드입니다.

사내망 반입 시 TGZ를 새 폴더에 푼 뒤 설치 EXE를 실행합니다. 업데이트하려면 Ned와 개인 Zed를 종료하고 기존 Ned 설치 경로를 선택하세요.

[변경 사항](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.4-rebuild1/docs/changes-0.4.4-rebuild1.md) · [폐쇄망 설치 안내](https://github.com/SungKyu-Kim39/AgentHarness/blob/v0.4.4-rebuild1/docs/offline-setup.md)

설치 파일 65,754개를 준비본과 대조했습니다. Windows Server에서 새 설치, 0.4.4 업데이트와 사용자 글로벌 스킬 보존을 확인했고 설치본 대상 검사 77건이 통과했습니다. 직원 PC의 Windows 10·11 GUI와 실제 사내 모델 검증은 남아 있어 사전 릴리스로 제공합니다.

[Windows 검사](https://github.com/SungKyu-Kim39/AgentHarness/actions/runs/46609537514) · [검증 기록](https://github.com/SungKyu-Kim39/AgentHarness/blob/main/docs/validation-0.4.4-rebuild1.md)
