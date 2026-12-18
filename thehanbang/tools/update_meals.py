#!/usr/bin/env python3
"""더한방 '오늘의 식단' 자동 업데이트.

네이버 블로그(thehanbang0157)의 "O월 O일 어르신들의 하루를 소개해 드립니다" 글에서
점심·간식·저녁 사진과 메뉴를 찾아 thehanbang/meals.js 와 img/meals/ 를 갱신한다.
GitHub Actions(.github/workflows/thehanbang-meals.yml)가 하루 몇 번 돌리고,
바뀐 게 있으면 커밋·푸시 → Cloudflare가 자동 배포한다.

글에서 찾는 방법 (블로그 글 모양이 바뀌면 여기를 고친다)
2026-11-21부터: '점심 : 메뉴, 메뉴' 줄 + 그 글 바로 앞 사진(끼니 수와 같을 때만) → extract_v2 (자세한 건 함수 설명)
사진을 못 정한 끼니는 사진 없이 메뉴만 싣는다(사이트가 메뉴만 있는 칸을 그린다)
그 전 글 모양:
- 글 문단에 '점심'이 있으면 점심, '저녁'+'식사'가 있으면 저녁, '간식'이 있으면 간식
- 메뉴: 그 문단의 다음 줄 (쉼표로 나뉜 음식 이름). 간식은 괄호 안 글자
- 사진: 그 문단 바로 다음에 오는 사진 묶음의 첫 장 (사진이 1~2장일 때만 — 활동 사진 묶음을 식판으로 잘못 잡지 않게)

필요한 것: Python 3.9+, Pillow
"""
import datetime
import email.utils
import hashlib
import html
import io
import json
import os
import re
import sys
import urllib.request

from PIL import Image, ImageOps

BLOG = 'thehanbang0157'
SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # thehanbang/
DATA = os.path.join(SITE, 'meals.js')
IMG_DIR = os.path.join(SITE, 'img', 'meals')
KEEP_DAYS = 40      # 사이트에 남겨 둘 최근 기록 수 (오래된 건 사진째 뺀다. 원본은 블로그에 있음)
RECHECK = 3         # 가장 최근 글 몇 개는 매번 다시 읽는다 (글을 올린 뒤 고친 경우)
V2_FROM = '2026-11-21'  # 이날부터 끼니 줄('점심 : …') 앞에 사진이 오는 새 글 모양 → extract_v2
SINCE = '2026-08-26'  # 이날부터 '하루 소개' 글 모양이 같다. 그 전 글은 식판 사진을 잘못 잡아서 안 쓴다
WIDTH = 760         # 저장할 사진 가로 크기
UA = ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 '
      '(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')
WEEKDAY = '월화수목금토일'
HEADER = ('// 자동으로 만들어지는 파일이에요 — tools/update_meals.py가 네이버 블로그에서 가져와 씁니다.\n'
          '// 손으로 고쳐도 되지만, 최근 3일치는 다음 갱신 때 블로그 내용으로 다시 덮어써져요.\n')


def get(url, referer=None):
    headers = {'User-Agent': UA}
    if referer:
        headers['Referer'] = referer
    with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
        return r.read()


# ---------- 기존 데이터 ----------
def load():
    if not os.path.exists(DATA):
        return []
    s = open(DATA, encoding='utf-8').read()
    return json.loads(s[s.index('['):s.rindex(']') + 1])


def save(meals):
    body = json.dumps(meals, ensure_ascii=False, separators=(',', ':'))
    body = body.replace('},{"d"', '},\n{"d"')
    new = HEADER + 'window.MEALS = ' + body + ';\n'
    old = open(DATA, encoding='utf-8').read() if os.path.exists(DATA) else ''
    if new != old:
        open(DATA, 'w', encoding='utf-8').write(new)
        return True
    return False


# ---------- 블로그 ----------
def rss_posts():
    """[(logNo, date)] — 제목에 'O월 O일'이 있는 글만, 최신순"""
    s = get(f'https://rss.blog.naver.com/{BLOG}.xml').decode('utf-8', 'replace')
    out = []
    for item in re.findall(r'<item>(.*?)</item>', s, re.S):
        title = html.unescape(re.sub(r'<!\[CDATA\[|\]\]>', '', re.search(r'<title>(.*?)</title>', item, re.S).group(1)))
        link = re.search(r'<link>(.*?)</link>', item, re.S).group(1)
        pub = re.search(r'<pubDate>(.*?)</pubDate>', item, re.S).group(1)
        m = re.search(r'(\d{1,2})월\s*(\d{1,2})일', title)
        log = re.search(r'/(\d{9,})', link)
        if not (m and log):
            continue
        year = email.utils.parsedate_to_datetime(pub.strip()).year
        try:
            day = datetime.date(year, int(m.group(1)), int(m.group(2)))
        except ValueError:
            continue
        out.append((log.group(1), day))
    return out


def clean(s):
    s = re.sub(r'<script.*?</script>', '', s, flags=re.S)
    s = re.sub(r'<br\s*/?>', '\n', s)
    s = re.sub(r'</p>', '\n', s)
    s = html.unescape(re.sub(r'<[^>]+>', '', s)).replace('​', '')
    s = re.sub(r'[ \t]+', ' ', s)
    s = re.sub(r' *\n *', '\n', s)
    return re.sub(r'\n+', '\n', s).strip()


def components(page):
    """글 본문을 [{'t':'text','v':글} | {'t':'img','v':[주소...]}] 순서대로"""
    if 'se-main-container' not in page:
        return []
    body = page.split('se-main-container', 1)[1]
    for end in ['<div class="post_footer_contents', '<div class="post_tag', 'id="post_footer', '<div class="wrap_postcomment']:
        body = body.split(end, 1)[0]
    out = []
    for part in re.split(r'<div class="se-component ', body)[1:]:
        kind = part.split('"', 1)[0].split()[0]
        inner = part.split('>', 1)[1] if '>' in part else part
        if kind in ('se-text', 'se-quotation', 'se-sectionTitle'):
            t = clean(inner)
            if t:
                out.append({'t': 'text', 'v': t})
        elif kind.startswith('se-image'):
            srcs = re.findall(r'"src"\s*:\s*"([^"]+)"', inner) or re.findall(r'data-lazy-src="([^"]+)"', inner)
            srcs = list(dict.fromkeys(x.split('?')[0] for x in srcs))
            # 블로그에서 깨진 사진(올리다 실패해 크기 0, 100×75 자리표시)은 표시해 둔다. 받으면 404라 쓰지 않는다
            broken = {x.split('?')[0] for x, size in re.findall(r'"src"\s*:\s*"([^"]+)"[^}]*?"fileSize"\s*:\s*"(\d+)"', inner) if size == '0'}
            if srcs:
                out.append({'t': 'img', 'v': srcs, 'broken': broken})
    return out


def menu_list(line):
    line = re.sub(r'^[^:：,]{0,12}[:：]\s*', '', line)  # 앞의 '점심 식사 : ' 같은 말머리는 뗀다
    items = [x.strip(' .·').replace('`', '') for x in re.split(r'[,，、]', line)]
    return [x for x in items if x and len(x) <= 20]


def find_menu(lines):
    """쉼표가 2개 이상인 첫 줄 = 메뉴 ("제육볶음, 멸치볶음, 배추김치, ...")"""
    for line in lines:
        if len(re.findall(r'[,，、]', line)) >= 2:
            return menu_list(line)
    return []


SERVE = r'(?:준비|제공|대접|마련|드)'  # '준비해 드렸어요', '제공해 드렸습니다', '드셨어요' …
ITEMS = r'[^\s,]+(?:(?:\s*,\s*|(?<=[와과])\s+)[^\s,]+)*'  # '팥죽', '대추차, 빵', '찐계란과 대추차'


def find_snack(lines):
    """간식 이름만 뽑는다 (문장 끝 '준비해 드렸어요' 같은 말은 뺀다).

    '간식(샤인머스캣, 보리과자)' / '간식은? 찐빵을 준비해드렸어요' / '간식으로 과일 도시락을 준비해 드렸어요'
    '팥죽을 오전 간식으로 준비해 드렸어요' / '오후 간식으로 대추차, 빵 제공해 드렸습니다'
    """
    text = ''
    for k, line in enumerate(lines):
        par = re.search(r'간식\s*\(([^)]+)\)', line)
        q = re.search(r'간식\s*(?:은|는)\s*\?\s*(.*)', line)
        before = re.search(r'(' + ITEMS + r')(?:을|를)\s*(?:오전|오후)?\s*간식으로\s*' + SERVE, line)
        by = re.search(r'간식으로\s*(.+?)(?:을|를)?\s*' + SERVE, line)
        if par:
            text = par.group(1)
        elif q:
            text = q.group(1) or (lines[k + 1] if k + 1 < len(lines) else '')
        elif before:
            text = before.group(1)
        elif by:
            text = by.group(1)
        text = tidy_snack(text)
        if text:
            break
    return text[:40]


def tidy_snack(text):
    """이름 뒤에 붙은 말투를 뗀다: '대추차, 빵 제공해' → '대추차, 빵', '수프와 호박죽이에요' → '수프와 호박죽'"""
    text = re.sub(r'\s*(?:을|를)?\s*' + SERVE + r'(?:해|하)?\s*(?:드|주).*$', '', text)
    text = re.sub(r'\s*(?:을|를)?\s*(?:준비|제공|대접|마련)(?:해|했|하|한).*$', '', text)
    text = re.sub(r'\s*(?:을|를)?\s*드(?:셨|렸|시|려|립).*$', '', text)
    text = re.sub(r'(?:이에요|예요|입니다|이랍니다|랍니다)$', '', text.strip(' .~!'))
    return text.strip(' .~!')


def extract(comps):
    """{'L': {'m': [...], 'src': url}, 'D': ..., 'S': {'t': '...', 'src': url}}"""
    found = {}
    for i, c in enumerate(comps):
        if c['t'] != 'text':
            continue
        nxt = comps[i + 1] if i + 1 < len(comps) else None
        if not (nxt and nxt['t'] == 'img' and 1 <= len(nxt['v']) <= 2):
            continue
        lines = c['v'].split('\n')
        for j, line in enumerate(lines):
            meal_word = re.search(r'식사|시간|식단|메뉴', line)
            if '점심' in line:
                kind = 'L'
            elif '저녁' in line:
                kind = 'D'
            elif '간식' in line:
                kind = 'S'
            else:
                continue
            if kind in found:
                break
            if kind == 'S':
                text = find_snack(lines[j:])
                if text and len(nxt['v']) == 1:
                    found['S'] = {'t': text, 'src': nxt['v'][0]}
            else:
                menu = find_menu(lines[j:])
                if menu or meal_word:  # "점심 식 후 오후 프로그램…" 같은 문장은 건너뜀
                    found[kind] = {'m': menu, 'src': nxt['v'][0]}
            break
    return found


# 끼니 줄: '점심 : …', '저녁 식사 : …', '간식 : …', '아침 : 누룽지', '아침간식 : 호박죽', '중간간식 : 달걀, 유자차'
MEAL_LINE = re.compile(r'^\s*((?:아침|오전|중간|오후)?\s*간식|아침|점심|저녁)(?:\s*식사)?\s*[:：]\s*(.+)$')
MAX_GROUP = 6  # 식단 사진 묶음은 끼니 수(많아야 4~5장)를 넘지 않는다. 이보다 큰 묶음은 활동 사진이다


def meal_kind(word):
    """'점심'→L, '저녁'→D, '간식'·'중간간식'·'오후간식'→S, '아침'·'아침간식'·'오전간식'→B(사이트엔 안 싣고 사진 순서만 맞춘다)"""
    word = word.replace(' ', '')
    if word == '점심':
        return 'L'
    if word == '저녁':
        return 'D'
    if word.startswith(('아침', '오전')):
        return 'B'
    return 'S'


def white_share(src):
    """사진에서 하얀 부분의 몫 (흰 식판은 크고, 회색 쟁반에 담은 간식은 작다)"""
    im = Image.open(io.BytesIO(get(src + '?type=w400', referer='https://blog.naver.com/')))
    px = im.convert('HSV').resize((100, 100)).tobytes()
    return sum(1 for k in range(0, len(px), 3) if px[k + 2] > 190 and px[k + 1] < 40) / 10000


def photos_before(comps, i):
    """메뉴 글 바로 앞의 사진들. 12.17처럼 사진을 한 장씩 따로 올린 칸이 이어지면 하나로 묶는다.
    반환: (사진 주소 목록, 깨진 사진 주소 집합). 여러 장 묶음을 만나면 거기서 멈춘다(그 앞은 활동 사진)."""
    srcs, broken = [], set()
    j = i - 1
    while j >= 0 and comps[j]['t'] == 'img':
        c = comps[j]
        if len(c['v']) > 1 and srcs:  # 한 장짜리 칸들 앞의 큰 묶음은 다른 사진
            break
        srcs = c['v'] + srcs
        broken |= c.get('broken', set())
        if len(c['v']) > 1:
            break
        j -= 1
    return srcs, broken


def extract_v2(comps):
    """2026-11-21부터의 글 모양: '오늘의 식단' 아래 '점심 : 메뉴, 메뉴' / '간식 : …' / '저녁 : …' 줄.

    사진은 메뉴 글 바로 앞의 사진들이고, 끼니 줄과 같은 수일 때만 쓴다(아침 줄도 센다).
    - 순서는 대개 끼니 줄 순서와 같지만 12.10은 점심·저녁·간식이었다.
      그래서 간식은 하얀 부분이 가장 작은 사진(색 그릇이 담긴 쟁반), 나머지는 앞에서부터 줄 순서대로
    - 사진 수가 끼니 수와 다르면(예: 활동 사진 10장 묶음이 메뉴 바로 앞에 있을 때) 사진은 안 쓰고 메뉴만 싣는다.
      2026-12-17에 이 경우 어르신 활동 사진이 점심·저녁 식판 자리에 들어간 적이 있다
    - 블로그에서 깨진 사진(크기 0)은 자리는 세되 싣지 않는다
    """
    found = {}
    for i, c in enumerate(comps):
        if c['t'] != 'text':
            continue
        rows = []
        for line in c['v'].split('\n'):
            m = MEAL_LINE.match(line)
            if not m:
                continue
            k = meal_kind(m.group(1))
            if k in found or k in [r for r, _ in rows]:
                k = 'X'  # 두 번째 간식 같은 줄: 사진 순서만 맞춘다
            rows.append((k, m.group(2).strip()))
        if not any(k in 'LSD' for k, _ in rows):
            continue
        srcs, broken = photos_before(comps, i)
        photos = {}
        if srcs and len(srcs) == len(rows) and len(srcs) <= MAX_GROUP:
            kinds = [k for k, _ in rows]
            rest = list(srcs)
            if 'S' in kinds and len(rows) > 1:
                good = [x for x in rest if x not in broken]
                snack = min(good, key=white_share) if good else rest[kinds.index('S')]
                photos['S'] = snack
                rest.remove(snack)
            for k, src in zip([k for k in kinds if k != 'S' or len(rows) == 1], rest):
                photos[k] = src
        for k, text in rows:
            if k not in 'LSD':
                continue
            src = photos.get(k)
            if src in broken:
                src = None
            if k == 'S':
                found['S'] = {'t': tidy_snack(text)[:40], 'src': src}
            else:
                found[k] = {'m': menu_list(text), 'src': src}
    return found


def save_photo(src, name):
    raw = get(src + '?type=w966', referer='https://blog.naver.com/')
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
    if im.width > WIDTH:
        im = im.resize((WIDTH, round(im.height * WIDTH / im.width)), Image.LANCZOS)
    os.makedirs(IMG_DIR, exist_ok=True)
    path = os.path.join(IMG_DIR, name)
    buf = io.BytesIO()
    im.save(buf, 'JPEG', quality=82, optimize=True, progressive=True)  # 사진 정보(EXIF·위치) 없이 저장
    data = buf.getvalue()
    if not (os.path.exists(path) and open(path, 'rb').read() == data):
        open(path, 'wb').write(data)
    return [im.width, im.height]


def build_entry(log, day):
    page = get(f'https://m.blog.naver.com/PostView.naver?blogId={BLOG}&logNo={log}').decode('utf-8', 'replace')
    comps = components(page)
    if day.isoformat() < V2_FROM:
        found = extract(comps)  # 예전 글은 끼니 글 '뒤'에 사진이 온다. 새 방법을 쓰면 앞 칸 사진을 잘못 잡는다
    else:
        found = extract_v2(comps)
        if not any(f.get('src') for f in found.values()):
            found = extract(comps) or found  # 사진을 하나도 못 정하면 예전 방법도 보고, 그것도 없으면 메뉴만
    if 'L' not in found and 'D' not in found:
        return None
    entry = {'d': f'{day.month}.{day.day:02d}', 'w': WEEKDAY[day.weekday()], 'ymd': day.isoformat(), 'log': log}
    stem = f'{day.month:02d}{day.day:02d}'
    for kind, word in (('L', 'lunch'), ('D', 'dinner'), ('S', 'snack')):
        if kind not in found:
            continue
        f = found[kind]
        entry[kind] = {'t': f['t']} if kind == 'S' else {'m': f['m']}
        if not f.get('src'):
            continue  # 사진을 못 정한 끼니는 메뉴만 (사람 사진을 잘못 싣는 것보다 낫다)
        try:
            wh = save_photo(f['src'], f'{stem}-{word}.jpg')
        except Exception as e:
            print(f'사진 못 받음 {stem}-{word}: {e}', file=sys.stderr)
            continue
        entry[kind] |= {'img': f'img/meals/{stem}-{word}.jpg', 'wh': wh}
    return entry


def main():
    meals = load()
    by_log = {m['log']: m for m in meals}
    posts = rss_posts()
    posts = [(log, day) for log, day in posts if day.isoformat() >= SINCE]
    todo = [(log, day) for k, (log, day) in enumerate(posts) if k < RECHECK or log not in by_log]
    for log, day in todo:
        try:
            entry = build_entry(log, day)
        except Exception as e:  # 한 글이 실패해도 나머지는 계속
            print(f'건너뜀 {log} ({day}): {e}', file=sys.stderr)
            continue
        if entry:
            old = by_log.get(log)
            for k in 'LSD':  # 이번에 사진을 못 받은 끼니는 전에 넣어 둔 사진을 그대로 둔다
                # (2026-12-17 글 사진은 블로그엔 보이지만 해외 서버(Actions)에선 404라 맥에서 받아 손으로 넣었다)
                if old and k in entry and not entry[k].get('img') and old.get(k, {}).get('img') \
                        and os.path.exists(os.path.join(SITE, old[k]['img'].split('?')[0])):
                    entry[k] |= {'img': old[k]['img'], 'wh': old[k]['wh']}
            by_log[log] = entry
            print(('다시 확인' if old else '새로 추가'), entry['ymd'], ', '.join(k for k in 'LSD' if k in entry))
    meals = [m for m in by_log.values() if m.get('ymd', '') >= SINCE]
    for m in meals:  # 예전에 말머리째 들어간 메뉴('점심 식사 : 제육볶음')도 바로잡는다
        for k in 'LD':
            if k in m and m[k].get('m'):
                m[k]['m'][0] = menu_list(m[k]['m'][0])[0] if menu_list(m[k]['m'][0]) else m[k]['m'][0]
    meals = sorted(meals, key=lambda m: m['ymd'], reverse=True)[:KEEP_DAYS]

    # 사진 주소 끝에 내용 지문(?v=)을 붙인다. 같은 이름 사진을 바꿔도 폰 브라우저가 하루 동안
    # 예전 사진을 다시 쓰지 않게 (2026-12-18 12.17 점심을 고쳤는데 폰에 사람 사진이 남았다)
    for m in meals:
        for k in 'LDS':
            if k in m and m[k].get('img'):
                rel = m[k]['img'].split('?')[0]
                path = os.path.join(SITE, rel)
                if os.path.exists(path):
                    m[k]['img'] = rel + '?v=' + hashlib.md5(open(path, 'rb').read()).hexdigest()[:8]

    # 사이트에서 빠진 날의 사진은 폴더에서도 뺀다
    used = {m[k]['img'].split('?')[0].split('/')[-1] for m in meals for k in 'LDS' if k in m and m[k].get('img')}
    if os.path.isdir(IMG_DIR):
        for f in os.listdir(IMG_DIR):
            if f.endswith('.jpg') and f not in used:
                os.remove(os.path.join(IMG_DIR, f))
                print('뺀 사진', f)
    print('meals.js', '바뀜' if save(meals) else '그대로', f'({len(meals)}일)')


if __name__ == '__main__':
    main()
