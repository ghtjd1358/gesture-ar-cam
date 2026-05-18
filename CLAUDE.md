# naruto-ar-cam

웹캠 손추적으로 나루토/사스케 술법 이펙트를 실시간 합성해 영상을 녹화·공유하는 모바일 친화 PWA.

## 페르소나
- 한국인 20-30대 커플
- 여친(아이폰 유저)이 일본 하이큐랜드/관광지에서 즉석 AR 영상을 찍어 인스타 스토리에 올림
- 즉흥성이 코어 가치 — 1분 이상 걸리면 안 씀
- 인스타 자동 업로드는 X. 공유 시트로 사용자가 직접 올림
- 영상 편집(트림/필터/자막)은 사용자의 기존 앱(CapCut/사진앱/iMovie)에 위임 — 우리 앱은 "녹화기"이지 "편집기"가 아님

## 핵심 기능 5개
1. 실시간 카메라 + MediaPipe Hands 손추적
2. 손 제스처 트리거로 캔버스 이펙트 합성
3. canvas.captureStream + MediaRecorder로 캔버스 자체 녹화
4. Web Share API로 사진앱/타앱 공유 (`<a download>` 폴백)
5. PWA 홈 화면 추가 → 풀스크린 앱처럼 사용

## 기술 스택
- HTML + Vanilla JS — 빌드 도구 없음
- MediaPipe Hands (CDN)
- MediaRecorder API (canvas captureStream)
- Web Share API (iOS 사진앱 저장)
- Service Worker (vanilla, 정적 자산 cache-first)
- Vercel (배포 + Preview URL)

v0 현재는 Vanilla JS + CDN으로 동작. 컨셉에 더 맞는 스택(Next.js / Vite + TS / React 등)으로 마이그레이션은 가능 — 단, 작동 중인 베이스를 깰 정도면 사용자와 사전 합의. "바이브 코딩 = 스택 자유롭게" 원칙.

## 코딩 규칙
- 추측 금지. 모르면 `docs/PRD.md`의 Open Questions에 기록.
- 검증 환경 1순위: **iOS Safari 16.4+** (MediaRecorder가 16.4부터 지원).
- 캔버스 합성 순서: 카메라 영상 → 손추적 가이드(옵션, 토글) → 이펙트 레이어.
- 녹화는 반드시 `canvas.captureStream()`. 원본 비디오 트랙 직접 녹화 금지 (이펙트 누락됨).
- **Feature detection 필수**, UA sniffing 금지. (`MediaRecorder.isTypeSupported`, `navigator.canShare?.({files})` 등)
- 다운로드 경로: 1차 `navigator.share({files})`, 2차 `<a download>`. URL.revokeObjectURL 잊지 말 것.
- 외부 라이브러리는 CDN 우선.
- 코드 안 식별자/주석은 영어. 마크다운 문서는 한국어.

## 테스트 환경 제약 (중요)
개발자 본인 폰은 **안드로이드** → iOS Safari 직접 테스트 불가. 다음 3-track 운영:

1. **여친 폰 + Vercel Preview URL** (코어 루프, 1순위)
   - 매 push마다 자동 생성되는 preview URL을 카톡으로 던져 즉시 피드백
2. **BrowserStack Live 무료 체험** (출시 전 회귀)
   - iOS Safari 16.4+ 실기기 한정 검증
3. **Feature detection 가드 + 디버그 오버레이** (코드 시점 차단)
   - URL에 `?debug=1` 시 화면 구석에 표시: userAgent, MediaRecorder MIME 지원 결과, `canShare({files})`, 마지막 에러, 현재 fps

이 제약 때문에 "iOS 기능 자체를 회피하는" 아키텍처 변경(예: 업로드→변환) 제안은 **금지**. 페르소나가 아이폰이라 회피 불가.

## 서브에이전트 (.claude/agents/)
- `repo-analyzer` — 외부 레포 분석 전용. 코드 변경 X.
- `recorder-integrator` — canvas.captureStream + MediaRecorder + Web Share 통합.
- `mobile-optimizer` — PWA manifest, SW, 카메라 토글, 풀스크린.
- `effect-tweaker` — 이펙트 미세 조정만.

## 스킬 (.claude/skills/)
- `add-effect` — 새 손추적 트리거 + 캔버스 그리기 함수 추가
- `ship-build` — 로컬 검증 → Vercel prod 배포

## 작업 흐름
`docs/prompts/01-05.md` 순서대로:
1. 클론 + 라이센스 확인 + 분석
2. 녹화 통합 plan
3. 녹화 구현
4. PWA + 모바일 폴리싱
5. 배포

## 크레딧
Inspired by [gprem09/naruto](https://github.com/gprem09/naruto). 라이센스 호환성은 `docs/source-analysis.md`에서 검증 후 진행.
