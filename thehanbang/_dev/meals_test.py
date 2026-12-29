#!/usr/bin/env python3
"""식단 사진 고르기 시험: python3 thehanbang/_dev/meals_test.py  (인터넷·모델 없이 바로 돈다)

실제로 있었던 블로그 글 모양을 줄여 적어 두고, 고른 사진이 맞는지 본다. 새 모양을 만나 고치면 여기에 한 줄 더한다.
  사진: T 식판, s 간식, p 죽, . 활동·사람, k 식판처럼 보이는 간식, x 사람이 식판 앞에 있는 사진, c 과일 상 뒤에 앉은 생신잔치 사진(12.24 실제 점수), ? 서버가 못 받은 사진   (붙은 글자 = 한 묶음)
  글: - 보통 글, [BLSD] 끼니 줄(아침·점심·간식·저녁)이 있는 글
  기대값: 끼니=사진 번호(글 안 순서, 1부터)
"""
import datetime
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'tools'))
import update_meals as um  # noqa: E402

LINE = {'B': '아침 : 흰죽', 'L': '점심 : 콩나물국, 불고기, 배추김치', 'S': '간식 : 귤', 'D': '저녁 : 오뎅국, 김, 배추김치'}
S = lambda **k: {'tray': 0, 'snack': 0, 'porridge': 0, 'people': 0, 'craft': 0} | k
SCORE = {'T': S(tray=1), 's': S(snack=.8, porridge=.2), 'p': S(porridge=.9, tray=.1), '.': S(people=.6, craft=.4),
         'x': S(tray=.67, people=.33), 'k': S(tray=.917, snack=.077),
         'c': S(tray=.501, snack=.168, porridge=.007, people=.077, craft=.247), '?': None}
CASES = [
    ('12.23 사진이 메뉴 글 뒤에 한 묶음', '- .......... - .......... ......... - .......... [BLSD] pTsT -', 'L=41 S=42 D=43'),
    ('12.18 한 장씩 네 칸, 메뉴 글 앞', '- - ........ - .......... - p T s T [BLSD] -', 'L=20 S=21 D=22'),
    ('12.17 서버가 못 받는 사진', '- - ? ? ? ? [BLSD] .......... . - ......', 'L=2 S=3 D=4'),
    ('12.16 메뉴 글 앞 세 장', '- .......... - ....... ...... TsT [LSD] -', 'L=24 S=25 D=26'),
    ('12.15 앞은 식단, 뒤는 활동 사진 열 장', '- ......... sTs [BLS] ..........', 'L=11 S=12'),
    ('12.10 순서가 점심·저녁·간식', '- - ......... - TTs [LSD] ..........', 'L=10 D=11 S=12'),
    ('12.07 활동 사진에 음식이 섞인 날', '- - TT [LD] ... - s.s....s.. -', 'L=1 D=2'),
    ('11.21 점심 글과 저녁 글이 따로 (사진이 앞)', '- .. - .. . - - T [L] T [D] - -', 'L=6 D=7'),
    ('점심 글과 저녁 글이 따로 (사진이 뒤)', '- .. - [L] T [D] T -', 'L=3 D=4'),
    ('12.24 생신잔치 사진이 같이 있는 날', '- .. ... ... .. - .. .. .. .. cc c. .. .. .. [LSD] TTk - -', 'L=29 D=30 S=31'),
    ('생신잔치 사진은 식판 자리에 있어도 안 씀', '- .... [LSD] ccc -', ''),
    ('묶음에 활동 사진과 식단이 같이', '- ......pTsT [BLSD] -', 'L=8 S=9 D=10'),
    ('메뉴는 맨 위, 사진은 맨 아래', '[BLSD] - .......... - ..... - pTsT', 'L=17 S=18 D=19'),
    ('간식 사진만 빠짐', '- ........ [LSD] TT -', 'L=9 D=10'),
    ('식사하는 어르신 사진은 안 씀', '- .... [LD] xx -', ''),
    ('음식 사진이 없음 → 활동 사진을 넣지 않음', '- .......... [LSD] ... -', ''),
    ('식판이 모자람 → 어느 끼니인지 몰라 비움', '- .... [LSD] T -', ''),
]


def build(layout):
    comps, scores, n = [], {}, 0
    for tok in layout.split():
        if tok == '-':
            comps.append({'t': 'text', 'v': '오늘도 즐거운 하루였습니다'})
        elif tok[0] == '[':
            comps.append({'t': 'text', 'v': '♥ 오늘의 식단\n' + '\n'.join(LINE[k] for k in tok[1:-1])})
        else:
            v = []
            for ch in tok:
                n += 1
                v.append(n)
                scores[n] = SCORE[ch]
            comps.append({'t': 'img', 'v': v})
    return comps, scores


bad = 0
for name, layout, want in CASES:
    got = um.pick_photos(*build(layout))
    got = {k: v for k, v in got.items() if k in 'LSD'}
    want = {k: int(v) for k, v in (x.split('=') for x in want.split())}
    bad += got != want
    print('통과' if got == want else f'실패 {got} ≠ {want}', name)

DAYS = [  # 제목, 올린 시각 → 식단 날짜, 제목에 날짜가 있는가
    ('12월 24일 어르신 치매예방 인지활동과 생신잔치', '2026-12-24 21:09', '2026-12-24', True),
    ('크리스마스 어르신 인지활동, 컬러링과 협동화·공작놀이', '2026-12-25 19:57', '2026-12-25', False),
    ('날짜 없이 다음 날 아침에 올린 글', '2026-12-26 08:30', '2026-12-25', False),
    ('12월 31일, 한 해를 마무리하며', '2027-01-01 10:00', '2026-12-31', True),
    ('1월 2일 새해 첫 토요일', '2027-01-02 16:30', '2027-01-02', True),
]
for title, pub, day, dated in DAYS:
    got = um.post_day(title, datetime.datetime.fromisoformat(pub))
    good = got == (datetime.date.fromisoformat(day), dated)
    bad += not good
    print('통과' if good else f'실패 {got}', '날짜:', title)
sys.exit(bool(bad))
