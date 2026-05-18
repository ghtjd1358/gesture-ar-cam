---
name: ship-build
description: 로컬 빌드 검증 → vercel deploy --prod → 배포 URL 반환. `/ship-build` 또는 "배포해줘". 검증 실패 시 즉시 멈춤.
---

# ship-build

배포 워크플로. 단계 순서대로 정확히 실행.

## 1. 작업본 디렉토리 확인
```bash
test -d app/ && test -f app/index.html || { echo "❌ app/ 폴더 또는 index.html 없음. 먼저 녹화 구현(prompts/03)부터."; exit 1; }
```

## 2. 로컬 정적 서버 띄우기 (백그라운드)
```bash
npx serve app/ -p 3000 &
SERVE_PID=$!
sleep 2
```

## 3. 200 OK 검증
```bash
STATUS=$(curl -sf -o /dev/null -w "%{http_code}" http://localhost:3000/)
kill $SERVE_PID 2>/dev/null
[ "$STATUS" = "200" ] || { echo "❌ 로컬 서버 응답 실패: $STATUS"; exit 1; }
echo "✅ 로컬 200 OK"
```

## 4. Vercel CLI 체크
```bash
command -v vercel >/dev/null 2>&1 || {
  echo "❌ Vercel CLI 미설치."
  echo "   설치: npm i -g vercel"
  echo "   설치 후 'vercel login' → 다시 /ship-build"
  exit 1
}
```

## 5. Production 배포
```bash
cd app && vercel deploy --prod --yes
```

## 6. URL 추출 + 사용자 안내
- 출력에서 `https://*.vercel.app` 패턴 추출
- 사용자에게 다음 형식으로 반환:
  ```
  ✅ 배포 완료
  Production: https://xxx.vercel.app
  → 여친한테 카톡으로 이 링크 던지면 됨. iOS Safari로 열고 "홈 화면에 추가" 한 번이면 PWA 설치 끝.
  ```

## 실패 시
- 로컬 서버 200 실패 → curl 에러 + 마지막 50줄 로그 보여주고 멈춤
- vercel CLI 미설치 → 설치 안내 후 멈춤
- vercel deploy 실패 → 출력 그대로 사용자에게 표시. 환경변수/도메인 추측 금지

## 금지
- `vercel.json` / `vercel.ts` 임의 수정 (사전 컨펌 없이)
- 환경 변수 임의 추가
- preview 배포 (이 스킬은 무조건 prod). preview는 `git push`로 자동 생성됨.
- 사용자 컨펌 없이 `vercel link` / `vercel project add`
