# naruto-ar-cam

> Inspired by [gprem09/naruto](https://github.com/gprem09/naruto). 라이센스 호환성은 `docs/source-analysis.md` 검증 후 진행.

웹캠 손추적으로 나루토 술법 이펙트를 실시간 합성해 영상을 녹화·공유하는 모바일 친화 PWA. 일본 여행 즉석 인스타 스토리용.

## 데모
- **Production**: https://naruto-mauve-five.vercel.app
- **Preview**: 매 PR마다 Vercel 자동 생성

## 사용 기술
- HTML + Vanilla JS — 빌드 도구 없음
- [MediaPipe Hands](https://google.github.io/mediapipe/solutions/hands.html) — 실시간 손추적
- MediaRecorder + canvas.captureStream — 캔버스 그대로 영상 녹화
- Web Share API — iOS 사진앱 저장 / 인스타 공유
- Service Worker (vanilla) — 정적 자산 cache-first PWA
- [Vercel](https://vercel.com) — 배포 + Preview URL

## 페르소나 / 목적
한국인 20-30대 커플. 여친이 일본 관광지에서 30초 이내 AR 영상 → 인스타 스토리. 즉흥성이 코어 가치.

## 실행 (로컬)
```bash
npx serve app/
# → http://localhost:3000 에서 PC 웹캠으로 동작 확인
```

iOS 실기 테스트는 Vercel preview URL을 모바일에서 열어 검증 (개발자 본인은 안드로이드 → 여친 폰을 QA 루프로 활용).

## 배포
```bash
vercel deploy --prod
```
또는 클로드 코드에서:
```
/ship-build
```

## 클로드 코드 환경 구조
이 레포는 **클로드 코드 워크플로 자체를 메타-포트폴리오로** 보여줌. 단계별 프롬프트 → 서브에이전트 호출 → 산출물 누적의 흐름이 `.claude/`와 `docs/prompts/`에 모두 기록됨.

```
.
├── CLAUDE.md                       # 프로젝트 규칙 + 컨텍스트 (한국어)
├── .claude/
│   ├── settings.json               # 권한 + 훅
│   ├── agents/
│   │   ├── repo-analyzer.md        # 외부 레포 분석 전문
│   │   ├── recorder-integrator.md  # 녹화 + 공유 통합
│   │   ├── mobile-optimizer.md     # PWA + 모바일 폴리싱
│   │   └── effect-tweaker.md       # 이펙트 미세 조정
│   └── skills/
│       ├── add-effect/SKILL.md     # /add-effect "<설명>"
│       └── ship-build/SKILL.md     # /ship-build
├── docs/
│   ├── PRD.md                      # 요구사항 한 장
│   ├── source-repo/                # 원본 클론 (gitignored)
│   ├── source-analysis.md          # 원본 분석 보고서 (#01 결과)
│   ├── plans/01-recorder.md        # 녹화 plan (#02 결과)
│   ├── test-checklist.md           # iOS 실기 테스트 항목
│   └── prompts/                    # 단계별 실행 프롬프트
│       ├── 01-clone-and-analyze.md
│       ├── 02-plan-recorder.md
│       ├── 03-implement-recorder.md
│       ├── 04-mobile-pwa.md
│       └── 05-deploy.md
├── app/                             # 우리 작업본 (#03 이후 생성)
│   ├── index.html
│   ├── main.js
│   ├── styles.css
│   ├── manifest.webmanifest
│   └── sw.js
└── README.md
```

## 작업 흐름
사용자가 `docs/prompts/01-05.md`를 순서대로 클로드에게 전달:

| # | 단계 | 호출 에이전트 | 산출물 |
|---|------|---------------|--------|
| 01 | 클론 + 라이센스 + 분석 | repo-analyzer | `docs/source-analysis.md` |
| 02 | 녹화 통합 plan | recorder-integrator | `docs/plans/01-recorder.md` |
| 03 | 녹화 구현 | recorder-integrator | `app/` (코드) |
| 04 | PWA + 모바일 | mobile-optimizer | manifest, sw.js, 메타 |
| 05 | 배포 | (skill: ship-build) | Vercel prod URL |

## iOS 테스트 전략 (개발자가 안드로이드라서)
1. **여친 폰 + Vercel Preview URL** — 매 push마다 카톡 링크
2. **BrowserStack Live (14일 무료)** — 출시 전 회귀 검증
3. **Feature detection + 디버그 오버레이** (`?debug=1`) — 코드 시점 차단

## 라이센스 / 크레딧
원본 베이스: [gprem09/naruto](https://github.com/gprem09/naruto). 라이센스 호환성은 `docs/source-analysis.md`에서 검증 후 명시.
이 레포의 자체 라이센스는 추후 결정.
