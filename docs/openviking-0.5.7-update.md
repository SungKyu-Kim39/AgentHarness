# OpenViking 0.5.7 업데이트 안내

Ned 0.4.6은 번들 OpenViking을 `0.5.5`에서 `0.5.7`로 업데이트합니다. 기존 사용자의 `%APPDATA%\Ned\openviking\data` 지식 저장소와 개인화 대화 기억, 프로젝트 색인, 설정 파일은 업데이트 과정에서 그대로 유지됩니다.

## 0.5.7 번들에서 바뀌는 구성

OpenViking `0.5.7`의 고정 Windows x64 wheel(`openviking-0.5.7-cp310-abi3-win_amd64.whl`)과 대응 소스(`openviking-0.5.7.tar.gz`)를 포함합니다.

`0.5.7`의 필수 의존성 요구사항에 맞춰 아래 패키지를 함께 고정했습니다.

| 패키지 | 버전 | 사유 |
| --- | --- | --- |
| `openviking` | `0.5.7` | 최신 안정 릴리스 업그레이드 |
| `litellm` | `1.103.10` | `openviking 0.5.7`의 `litellm<1.103.11,>=1.103.10` 제약 유지 |
| `aiosqlite` | `0.22.1` | `openviking 0.5.7` 신규 필수 의존성 (`aiosqlite<1,>=0.20`) |
| `SQLAlchemy` | `2.0.58` | `openviking 0.5.7` 신규 필수 의존성 (`SQLAlchemy[asyncio]<2.1,>=2.0.54`) |
| `greenlet` | `3.5.6` | `SQLAlchemy[asyncio]` Windows x64 필수 런타임 의존성 |

전체 Windows Python 패키지 의존성 그래프(마커·버전 제약)를 빌드 시점에 재검증했으며, `studio-assets-lock.json`도 OpenViking `0.5.7`의 `web_studio/dist/index.html` 해시로 갱신했습니다.

## 오프라인·보안 경계 유지

- 순수 Python SDK의 무손실 ZIP 배치, 정적 토크나이저 자료, 앱 전용 실행·종료와 외부 연결 제한은 동일하게 유지합니다.
- 사용자 PC에서 `pip` 설치나 온라인 다운로드를 수행하지 않습니다. 대응 소스와 라이선스는 반입 TGZ의 `source/`에 함께 제공합니다.
- 확인한 버전과 파일 SHA-256 해시는 [업그레이드 잠금 파일](../openviking-upgrade-lock.json), [Windows Python 잠금 파일](../python-runtime-lock.json), [Studio 자산 잠금 파일](../studio-assets-lock.json), [설치 최적화 잠금 파일](../release-runtime-lock.json)에 기록합니다.

## 이전 버전에서 업데이트할 때

업데이트 전 진행 중인 작업을 마치고 Ned와 개인 Zed를 완전히 종료한 뒤 `Ned-0.4.6-win-x64.exe`를 기존 설치 경로에 실행합니다. `0.3.7` 이전의 구형 `l-vibe` 네임스페이스 자료가 남아 있는 경우 기존과 동일하게 비공개 백업 후 `ned` 계정으로 자동 이관합니다. 이관 세부 절차는 [OpenViking 0.5.5 이관 기록](openviking-0.5.5-update.md)을 참고하세요.
