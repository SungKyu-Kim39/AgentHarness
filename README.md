# Ned 0.6.1 rebuild2 설치 EXE 다운로드 전용 브랜치 (`download-exe`)

GitHub Releases 직접 다운로드가 차단된 사내망 환경에서 **`Code → Download ZIP`** 경로로 `Ned-0.6.1-rebuild2-win-x64.exe`를 내려받을 수 있도록 만든 전용 브랜치입니다. (`main` 소스 이력과는 분리되어 있습니다.)

## 사용 방법
1. GitHub 상단에서 이 브랜치(`download-exe`)가 선택된 상태에서 **`Code` → `Download ZIP`**을 클릭해 압축 파일을 내려받습니다.
2. 압축을 한 폴더에 모두 풉니다.
3. 폴더 안의 **`make-installer.bat`**을 더블클릭합니다.
   - 분할 파일 17개(`part01`~`part17`)를 원본 `Ned-0.6.1-rebuild2-win-x64.exe`으로 합치고 SHA-256 해시를 자동 검증합니다.
   - `[OK] Ned-0.6.1-rebuild2-win-x64.exe created and SHA-256 verified.` 메시지가 나오면 생성된 EXE를 실행해 설치·업데이트합니다.

## 검증 정보
- 파일명: `Ned-0.6.1-rebuild2-win-x64.exe`
- 크기: `1,396,692,173` bytes
- SHA-256: `45ec48eadb44fe75f55e5c657ddff01fdfe804da155c4fe53dcd000c7a681e04`
