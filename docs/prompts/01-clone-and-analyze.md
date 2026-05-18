`docs/source-repo/` 폴더에 https://github.com/gprem09/naruto 를 클론해줘.

그 다음:
1. **라이센스 먼저 확인** — `docs/source-repo/LICENSE`(또는 README의 License 섹션)를 읽어 종류 식별. 라이센스가 없거나 우리 사용에 부적합한 형태(GPL 강제 공개 등)면 즉시 멈추고 사용자에게 컨펌 요청.
2. `repo-analyzer` 서브에이전트 호출해서 `docs/source-analysis.md` 보고서 작성.

보고서 항목:
- 라이센스 종류 + fork/inspired 사용 가능 여부
- 진입점 (index.html, 메인 JS 경로)
- 외부 라이브러리 (CDN URL, 버전, 역할 — MediaPipe Hands 버전 특히)
- 손추적 → 이펙트 합성 핵심 함수 위치 + 호출 흐름 (`파일:줄`)
- 캔버스 구조 (개수, 합성 순서)
- 카메라 setup (getUserMedia 호출 지점)
- MediaRecorder 통합 후보 위치 (`파일:줄`)
- iOS Safari 호환성 위험 항목

코드 변경 절대 금지. 보고서만.
