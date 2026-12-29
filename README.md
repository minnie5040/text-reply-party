# 읽씹금지

제일 웃긴 답장을 보내는 사람이 이기는 문자 답장 파티게임. 한 명이 문자를 보내면 나머지가 답장하고, 다 같이 붐업 👍 붐따 👎를 눌러 점수를 준다. 2~8명이 각자 폰으로 한다. 두 명이면 답장을 2장 보내고 랜덤 답장 1장이 섞이고 문자를 보낸 사람이 하나를 뽑는다. 욕설과 성적인 농담이 나오는 성인용이다.

**게임하기: https://minnie5040.github.io/text-reply-party/**

로그인도 설치도 필요 없다. 한 명이 방을 만들고 QR이나 초대 링크로 친구를 부른다.

## 카드 고치기

`cards/spicy.json`의 문구를 고쳐 `main`에 올리면 몇 분 뒤 사이트에 반영된다. 새 문구는 끝에 추가하고, 게임 중에는 올리지 않는 것이 좋다.

## 동작 방식

- 게임 서버가 없다. 참가자 한 명의 폰이 진행하고, 그 폰이 꺼지면 다음 사람이 이어받는다.
- 상태는 무료 공개 MQTT 중계 서버 세 곳(EMQX, HiveMQ, Mosquitto)에 동시에 보낸다. 가용성 보장은 없지만 한 곳만 살아 있어도 된다.
- 내용은 초대 링크의 `#` 뒤에 있는 열쇠로 암호화한다. 링크를 가진 사람만 방에 들어오고 내용을 볼 수 있다.
- 상태가 모든 참가자의 브라우저로 가므로, 개발자 도구를 쓰면 남의 손패를 볼 수 있다.

## 개발

Node.js 22 이상.

    npm install
    npm test                                   # 규칙 테스트
    npx vite -c web/vite.config.ts             # 개발 서버
    npm run build:web && npm run e2e:web       # 가상 폰 시험 (Playwright 필요)
    node tests/web-scenarios.mjs               # 재입장, 탭 두 개, 정원 초과 같은 상황
    CASE=slow node tests/web-chaos.mjs         # 느린 인터넷 (skew, small, freeze, monkey도 있음)

| 위치 | 내용 |
|---|---|
| `server/room.ts` | 게임 규칙과 제한 시간. 모든 판이 함께 쓴다 |
| `src/game.tsx` | 게임 화면. 모든 판이 함께 쓴다 |
| `src/mesh.ts` | 서버 없이 진행자를 정하고 이어받는 부분 |
| `web/` | 깃허브 페이지판 (지금 쓰는 판) |
| `artifact/` | Claude 아티팩트판. `npm run build:artifact` |
| `server/index.ts`, `src/App.tsx` | 서버판. `npm run build && npm start` |
| `docs/` | 기획서와 디자인 시안 |
