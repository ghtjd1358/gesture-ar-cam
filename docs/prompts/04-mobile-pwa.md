`mobile-optimizer` 서브에이전트 호출. `app/` 안에 다음 추가:

## 파일
- `app/manifest.webmanifest`
  - name: "Naruto AR Cam", short_name: "NarutoAR"
  - icons 192/512 (없으면 임시 SVG로 자리만 잡기)
  - **display: `minimal-ui`로 시작** (iOS 카메라 권한 안정성, 추후 standalone 전환 검토)
  - theme_color: 검정, background_color: 검정
- `app/sw.js` (vanilla service worker)
  - 정적 자산만 cache-first (`.js .css .html .png .svg .webmanifest .ico .woff2`)
  - **blob:, mediastream:, data: 스키마 절대 가로채지 말 것**
  - non-GET / Range 요청 패스
- `app/index.html` 메타
  - `<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">`
  - `<meta name="apple-mobile-web-app-capable" content="yes">`
  - `<meta name="apple-mobile-web-app-status-bar-style" content="black-translucent">`
  - `<meta name="theme-color" content="#000000">`
  - 매니페스트 + SW 등록 스크립트

## 기능
- 전면/후면 카메라 토글 (`facingMode: user/environment`)
- 풀스크린 토글 (`Document.requestFullscreen` — iOS 막히면 fail silently)
- 녹화 직후 미리보기 모달 (재생 + 다시찍기 + 공유)
- 가로 회전 lock 시도 (iOS 막으면 그냥 둠)

## 검증
- `docs/test-checklist.md`에 PWA 항목 추가
- 마지막 게이트: **여친 폰에서 홈 화면 추가 → 풀스크린 PWA로 카메라 권한 정상 → 녹화 → 사진앱 저장 성공**
