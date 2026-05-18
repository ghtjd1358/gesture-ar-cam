`recorder-integrator` 서브에이전트 호출. `docs/source-analysis.md` 읽고 다음을 `docs/plans/01-recorder.md`로 저장 (Plan만, 코드 변경 X).

## 항목
- UI: 녹화 시작/정지 버튼 위치 + 마크업
- canvas.captureStream() 호출 지점 + fps 설정
- MediaRecorder MIME 폴백 체인:
  1. `video/mp4;codecs=avc1` (iOS 16.4+)
  2. `video/webm;codecs=vp9`
  3. `video/webm;codecs=vp8`
  4. 모두 실패 시 안내 메시지
- ondataavailable / onstop 흐름
- **다운로드/공유 경로**:
  - 1차: `navigator.canShare?.({files:[...]})` 가능 시 → `navigator.share({files})`
  - 2차: `<a download>` 링크
  - URL.revokeObjectURL 시점 명시 (메모리 누수 방지)
- 녹화 중 시각 표시 (REC 점멸 + 타이머)
- 마이크 오디오 토글 (디폴트 ON)
- **디버그 오버레이** (`?debug=1`)에 노출할 항목 리스트:
  - userAgent
  - 각 MIME isTypeSupported 결과
  - canShare 가능 여부
  - 마지막 에러
  - 현재 fps, blob 크기

iOS Safari 16.4+ 검증 가능 여부 항목별 ✅/❓ 표시.
