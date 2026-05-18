```
/ship-build
```

(스킬이 알아서: 로컬 200 검증 → vercel deploy --prod → URL 반환)

## 첫 배포 시 추가 단계
1. Vercel 프로젝트 설정에서 **Preview URL 자동 생성** 확인
2. `git push` → 매 push마다 새 preview URL 생성 → 카톡으로 여친에게 던지는 QA 루프 시작
3. 출시 직전 BrowserStack Live(무료 체험)에서 iOS Safari 16.4+ 회귀 검증

## 배포 후 README.md의 "Production" 자리에 URL 채우기
README의 "Production: _첫 배포 후 추가_"를 실제 URL로 교체 → 별도 커밋.
