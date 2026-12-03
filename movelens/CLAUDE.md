# MoveLens (movelens)

브라우저에서 Stockfish 19 WASM으로 Chess.com 경기와 PGN 기보를 무료 복기하는 웹앱(PC·안드로이드 PWA).
- 주소: https://movelens.mysitebox.workers.dev/ (Worker `movelens`, Actions 자동 배포 `.deploy-actions`).
- 설계·결정·남은 일: My-site-private `context/knowledge/4-내-사이트/movelens-사이트-구조.md`.

## 폴더
- 루트(`.`) — Cloudflare Workers에 바로 올라가는 빌드 결과물(`index.html`, `assets/`, `stockfish/`, `icon.svg`, `manifest.webmanifest`, `sw.js`). 손으로 고치지 않고 `_dev/build.sh`로 갱신한다.
- `_dev/` — React + TypeScript + Vite 소스.
  - `src/lib/stockfish.ts` — Stockfish 19 lite-single WASM(1.8MB, 싱글스레드라 COOP/COEP 헤더 불필요) Web Worker 래퍼 + 전체 경기 순차 분석.
  - `src/lib/tree.ts` — 트리 기반 기보(`MoveTree`, 분기 생성·탐색·삭제) 및 잡힌 기물·기물 점수차 계산.
  - `src/lib/explain.ts` — 메이트 허용·기물 상실·기물 획득 기회 놓침 등 구체적 전술 해설 생성기.
  - `src/lib/sound.ts` — Web Audio API 합성 체스 착수·캡처·체크·캐슬링·정답 효과음.
  - `src/lib/eval.ts` — 승률(Win%) 변환, 수 분류(`book/best/excellent/good/inaccuracy/mistake/blunder`), 백/흑 전체 및 구간별(오프닝/미들/엔드) 정확도 계산, UCI→SAN 변환.
  - `src/lib/chesscom.ts` — Chess.com Public API(`api.chess.com/pub/player/{user}/games/...`) 연동.
  - `src/lib/pgn.ts` — `chess.js` PGN 파싱, `[%clk]` 남은 시간 추출, 오페라 게임 샘플.
  - `src/lib/share.ts` — 공유 URL(`?user=&game=` / `#pgn=`) 인코딩·디코딩.
  - `src/components/` — `ChessBoard.tsx`(포인터 드래그·슬라이드 애니메이션), `ChessPieces.tsx`, `MiniPieceIcon.tsx`, `CapturedStrip.tsx`, `EvalBar.tsx`, `EvalChart.tsx`, `GameSidebar.tsx`(서랍형), `ReviewPanel.tsx`(PC·태블릿의 복기·리포트 2탭, 최선수 보기, 다시 두기), `MoveList.tsx`(기보 표와 분기 트리)·`ReportView.tsx`(리포트: 백·흑 맞대결 머리, 경기 흐름 그래프, 가운데 딱지 막대표, 핵심 장면 작은 보드)·`CandidateLines.tsx`(추천 수: 최선 수는 크게, 대안은 한 줄씩, 올리면 보드 미리 보기)는 PC 패널과 폰이 같이 쓴다, `MiniBoard.tsx`(FEN으로 그리는 작은 정지 보드), `PhoneReview.tsx`(폭 540px 이하 세로 폰 전용 한 화면 복기: 코치 말 띠·보드·기보 한 줄·아래 고정 버튼, 나머지는 서랍. `App.tsx`의 `useIsPhone`이 고른다), `SettingsModal.tsx`.
  - `src/lib/__tests__/core.test.ts` — Vitest 단위 테스트 15개. `engine-race.test.ts` — 멈춘 탐색의 늦은 줄이 새 국면에 섞이지 않는지(가짜 워커).

## 명령어
- 처음 1회: `cd movelens/_dev && npm ci`
- 테스트 + 빌드 + 루트 반영: `bash movelens/_dev/build.sh`
- 로컬 확인: `cd movelens/_dev && npm run dev`
- 배포: `My-site` `main`에 푸시하면 `.github/workflows/deploy-new-sites.yml`이 자동 배포한다.
