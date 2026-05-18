# naruto-ar-cam — Product Requirements

## Goal
나루토 술법 이펙트가 실시간 합성된 영상을 모바일에서 즉시 녹화·공유할 수 있는 PWA. 인스타 스토리 즉석 업로드용.

## Persona
- 한국인 20-30대 커플
- 여친(아이폰 유저)이 일본 하이큐랜드/관광지에서 30초 이내로 영상 만들어 인스타 스토리에 올림
- 데이트의 즉흥성이 핵심 가치 — 1분 이상 걸리면 안 씀

## Core User Flow (5단계)
1. 카톡 링크 클릭 → Safari에서 PWA 열림
2. 카메라 권한 허용 → 손추적 라이브 미리보기
3. 손 모양/제스처 → 이펙트 발동 + 녹화 시작/정지
4. 녹화 직후 미리보기 → "공유" 버튼
5. iOS 공유 시트 → "비디오 저장" 또는 인스타 직행

## In Scope
- 실시간 카메라 + MediaPipe Hands 손추적
- 캔버스 합성 + canvas.captureStream + MediaRecorder
- Web Share API 우선, `<a download>` 폴백
- PWA (manifest + 정적 자산 SW)
- 전후면 카메라 토글
- 풀스크린 모드 시도
- 디버그 오버레이 (`?debug=1`)
- Vercel preview URL 기반 QA 루프

## Out of Scope
- 백엔드, 회원가입, DB
- 인앱 영상 편집 (트림/필터/자막) — 사용자의 기존 앱(CapCut/사진앱/iMovie)에 위임
- 인스타 자동 업로드 — 공유 시트로 사용자 수동
- 네이티브 iOS 앱 / App Store
- 결제, 구독

## Success Criteria
1. 여친 아이폰 (iOS Safari **16.4+**)에서 녹화 → 사진앱 저장 성공
2. 녹화-공유 사이클 30초 이내
3. PWA 홈 화면 추가 후 풀스크린 동작 + 카메라 권한 정상
4. 안드로이드 Chrome / 데스크톱 Chrome에서 동일 플로우 동작
5. PC 데스크톱에서 30fps 손추적 + 이펙트 합성 유지
6. 녹화 영상이 사진앱에서 CapCut/iMovie로 전달되어 편집 가능

## Tech Stack
- HTML + Vanilla JS (빌드 도구 없음)
- MediaPipe Hands (CDN)
- MediaRecorder API (canvas captureStream)
- Web Share API (iOS 사진앱 저장 + 인스타 공유)
- Service Worker (vanilla)
- Vercel (배포 + Preview URL)

## Testing Strategy
개발자가 안드로이드 사용 → iOS 직접 테스트 불가. 다음 3-track:
1. **여친 폰 + Vercel preview URL** — 매 push마다 카톡 링크 → 즉시 피드백 (코어 루프)
2. **BrowserStack Live (무료 체험 14일)** — 출시 전 회귀 검증
3. **Feature detection + 디버그 오버레이** — 코드 시점 사고 사전 차단

## Open Questions
- [ ] 원본 레포(gprem09/naruto)의 정확한 라이센스? → prompts/01 후 확정
- [ ] iOS Safari 16.4 미만 사용자 비율 — 게이트할지, 폴백 보일지
- [ ] 녹화 시 마이크 오디오 디폴트 ON/OFF (현재 디폴트 ON, 토글 제공)
- [ ] PWA `display` 값 — `standalone` vs `minimal-ui` (iOS 카메라 권한 안정성에 따라)
- [ ] 가로/세로 영상 모두 지원할지, 세로(9:16)만 강제할지 — 인스타 스토리 비율
- [ ] 이펙트 발동 사운드 포함 여부 (저작권 이슈 가능)
