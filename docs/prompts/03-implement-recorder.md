`docs/plans/01-recorder.md` plan을 그대로 실행.

## 작업본 분리 정책
- 원본은 `docs/source-repo/` 안에 그대로 둠 (참조용, 수정 금지)
- 우리 작업본은 루트의 `app/` 폴더에 fork
  - `app/index.html`, `app/main.js`, `app/styles.css` 등
- git 커밋은 사용자가 직접 함 — 너는 커밋 X

## 검증
- 끝나면 `npx serve app/` 띄워서 PC 웹캠으로 녹화→공유 직접 테스트
- iOS 검증은 사용자가 모바일에서 함 → `docs/test-checklist.md` 작성:
  - iOS Safari 16.4+ 단말 체크리스트
  - 카메라 권한, MIME 폴백, 공유 시트, 사진앱 저장, CapCut 전달
- 디버그 오버레이(`?debug=1`)가 화면 우상단에 정상 표시되는지 확인

## 강제 사항
- Feature detection 가드 모든 곳에 박을 것 (UA sniffing 금지)
- 원본 비디오 트랙 직접 녹화 금지 → 무조건 캔버스 captureStream
- URL.revokeObjectURL 빠뜨리지 말 것
- 작은 단위로 커밋 가능한 형태로 변경 (사용자가 직접 커밋)
