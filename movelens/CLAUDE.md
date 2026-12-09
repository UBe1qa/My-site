# MoveLens (movelens)

브라우저에서 Stockfish 19 WASM으로 Chess.com 경기와 PGN 기보를 무료 복기하는 웹앱(PC·안드로이드 PWA).
- 주소: https://movelens.lumenlab.page/ (Worker `movelens`, Actions 자동 배포 `.deploy-actions`). 예전 주소 movelens.mysitebox.workers.dev 는 `worker.js`가 같은 페이지로 301 넘긴다(공유 링크의 `?user=&game=`·`#pgn=` 유지). 설정 창 아래에 lumenlab.page로 가는 줄이 있다.
- 설계·결정·남은 일: My-site-private `context/knowledge/4-내-사이트/movelens-사이트-구조.md`.

## 폴더
- 루트(`.`) — Cloudflare Workers에 바로 올라가는 빌드 결과물(`index.html`, `assets/`, `stockfish/`, `icon.svg`, `manifest.webmanifest`, `sw.js`). 손으로 고치지 않고 `_dev/build.sh`로 갱신한다.
- `_dev/` — React + TypeScript + Vite 소스.
  - `src/lib/stockfish.ts` — Stockfish 19 lite-single WASM(1.8MB, 싱글스레드라 COOP/COEP 헤더 불필요) Web Worker 래퍼. 전체 경기 분석은 `analyze.ts`에 맡긴다.
  - `src/lib/pool.ts` — 전체 경기 분석의 탐색을 엔진 여러 개(PC 최대 6, 폰 최대 3, 코어 수 −1)가 나눠 맡는 줄 세우기(`createSearchPool`). 탐색할 국면을 경기 순서대로 미리 줄 세우고 엔진마다 다음 것을 가져간다. 판정은 그대로 경기 순서로 나온다. 엔진 하나일 때와 '실수' 경계 정확도는 같고, 같은 경기를 다시 분석하면 정확도 숫자가 1~2점 오갈 수 있다(엔진마다 본 국면이 달라서).
  - `src/lib/analyze.ts` — 전체 경기 분석(`analyzePlies`). 얕은 탐색은 바로 다음 국면에서 보이는 것(두 수 뒤 메이트 등)을 놓치므로, 뒤 국면 4개의 점수를 앞 국면에 되돌려 반영한 뒤에 수를 판정하고(`refinePosition`), 깊이 14 미만(폰 기본 10)에서는 부정확 이상으로 보이는 수의 비교 대상인 엔진 수와 그 수 자체를 2수 더 깊게 다시 본다(깊이 14부터는 판정이 안 바뀌는데 시간만 두 배라 뺌, `CHECK_BELOW_DEPTH`). 판정은 엔진보다 3수 늦게 나온다.
  - `src/lib/tree.ts` — 트리 기반 기보(`MoveTree`, 분기 생성·탐색·삭제) 및 잡힌 기물·기물 점수차 계산.
  - `src/lib/explain.ts` — 메이트 허용·기물 상실·기물 획득 기회 놓침 등 구체적 전술 해설 생성기.
  - `src/lib/sound.ts` — 효과음. 기본 묶음 `studio`는 `public/sounds/studio/`의 WAV 일곱 개(착수·잡기·캐슬링·체크·경기 끝·정답·오답), `classic`은 예전 Web Audio 합성음. 파일을 못 받으면 합성음으로 대신한다. 설정 `soundSet`(보드 탭 '효과음 종류')으로 고른다. 파일은 미렐로로 종류마다 세 개씩 뽑아 사용자가 귀로 고른 것이고(Claude는 소리를 들을 수 없다), 앞뒤 빈 구간 자르기와 크기 맞추기는 `tools/trim-sounds.mjs`.
  - `src/lib/eval.ts` — 승률(Win%) 변환, 수 분류(`book/best/excellent/good/inaccuracy/mistake/blunder`), 백/흑 전체 및 구간별(오프닝/미들/엔드) 정확도 계산, UCI→SAN 변환. `pickShownEval`: 한 국면에는 엔진 결과 하나만 보인다(저장된 분석 결과 → 실시간 탐색이 그만큼 깊어지거나 끝나면 실시간 결과). 평가 막대·수 카드·화살표·추천 수 목록이 모두 이 결과 하나를 읽어서, 국면 평가치는 늘 첫 추천 수의 평가치와 같다.
  - `src/lib/chesscom.ts` — Chess.com Public API(`api.chess.com/pub/player/{user}/games/...`) 연동.
  - `src/lib/pgn.ts` — `chess.js` PGN 파싱, `[%clk]` 남은 시간 추출, 오페라 게임 샘플.
  - `src/lib/share.ts` — 공유 URL(`?user=&game=` / `#pgn=`) 인코딩·디코딩.
  - `src/components/` — `ChessBoard.tsx`(포인터 드래그·슬라이드 애니메이션), `ChessPieces.tsx`, `MiniPieceIcon.tsx`, `CapturedStrip.tsx`, `EvalBar.tsx`, `EvalChart.tsx`, `GameSidebar.tsx`(서랍형), `ReviewPanel.tsx`(PC·태블릿의 복기·리포트 2탭, 최선수 보기, 다시 두기), `MoveList.tsx`(기보 표와 분기 트리)·`ReportView.tsx`(리포트: 백·흑 맞대결 머리, 경기 흐름 그래프, 가운데 딱지 막대표, 핵심 장면 작은 보드)·`CandidateLines.tsx`(추천 수: 최선 수는 크게, 대안은 한 줄씩, 올리면 보드 미리 보기. 폰에서는 줄마다 이어지는 수를 옆에 붙인 얇은 줄, 한 번 켜면 수를 넘겨도 유지)는 PC 패널과 폰이 같이 쓴다, `MiniBoard.tsx`(FEN으로 그리는 작은 정지 보드), `PhoneReview.tsx`(폭 540px 이하 세로 폰 전용 한 화면 복기: 코치 말 띠·보드·기보 한 줄·아래 고정 버튼, 나머지는 서랍. `App.tsx`의 `useIsPhone`이 고른다), `SettingsModal.tsx`.
  - `src/lib/__tests__/core.test.ts` — Vitest 단위 테스트. `engine-race.test.ts` — 멈춘 탐색의 늦은 줄이 새 국면에 섞이지 않는지(가짜 워커). `analyze.test.ts` — 샘플 경기의 깊이 10 엔진 답을 녹음한 `fixtures/opera-depth10.json`으로 15.Bxd7+가 블런더로 나오지 않는지(다시 녹음: `npx vite-node tools/record-fixture.ts src/lib/__tests__/fixtures/opera-depth10.json`).
  - `src/lib/__tests__/sound.test.ts` — 녹음 묶음에 일곱 소리 파일이 다 있는지, 파일이 없으면 합성음이 나는지.
  - `src/lib/__tests__/pool.test.ts` — 엔진 셋이 나눠 해도 판정이 같은지, 고장 난 엔진의 탐색을 다른 엔진이 넘겨받는지.
  - `tools/replay.ts` — Node에서 같은 엔진으로 경기들을 여러 깊이로 분석해 판정을 비교한다(분석 방식을 바꿀 때 깊이 18 결과와 견줘 본다, `ENGINES=3`을 주면 사이트처럼 엔진 여러 개로). `tools/mkgames.ts` — 실수가 섞인 시험용 경기 만들기. `tools/calibrate.ts` — 정확도 식 맞추기.

## 명령어
- 처음 1회: `cd movelens/_dev && npm ci`
- 테스트 + 빌드 + 루트 반영: `bash movelens/_dev/build.sh`
- 로컬 확인: `cd movelens/_dev && npm run dev`
- 배포: `My-site` `main`에 푸시하면 `.github/workflows/deploy-new-sites.yml`이 자동 배포한다.
