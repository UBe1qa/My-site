#!/usr/bin/env python3
"""더한방 '오늘의 식단' 자동 업데이트.

네이버 블로그(thehanbang0157)의 "O월 O일 어르신들의 하루를 소개해 드립니다" 글에서
점심·간식·저녁 사진과 메뉴를 찾아 thehanbang/meals.js 와 img/meals/ 를 갱신한다.
GitHub Actions(.github/workflows/thehanbang-meals.yml)가 하루 몇 번 돌리고,
바뀐 게 있으면 커밋·푸시 → Cloudflare가 자동 배포한다.

글에서 찾는 방법 (블로그 글 모양이 바뀌면 여기를 고친다)
- 메뉴: '점심 : 메뉴, 메뉴' 같은 끼니 줄
- 사진: 자리가 아니라 내용으로 찾는다. 글 안의 사진을 모두 보고 음식만 가린 뒤(food_photo.py) 끼니에 맞춘다 → pick_photos
  (사진 자리는 2026-11-21에 글 뒤→앞, 12-19에 다시 뒤로 바뀌었고 그때마다 사진이 빠지거나 사람 사진이 들어갔다)
- 사진을 못 정한 끼니는 메뉴만 싣고, 14일 동안 매번 다시 찾아본다
- 이상한 점(사진 못 찾음, 메뉴 못 읽음)은 MEALS_REPORT 파일에 적는다 → Actions가 GitHub 이슈로 알린다
2026-11-21 전 글 모양(이미 다 넣었고, 끼니 줄이 없는 글을 만나면 메뉴를 읽는 데만 쓴다):
- 글 문단에 '점심'이 있으면 점심, '저녁'+'식사'가 있으면 저녁, '간식'이 있으면 간식
- 메뉴: 그 문단의 다음 줄 (쉼표로 나뉜 음식 이름). 간식은 괄호 안 글자
- 사진: 그 문단 바로 다음에 오는 사진 묶음의 첫 장 (사진이 1~2장일 때만 — 활동 사진 묶음을 식판으로 잘못 잡지 않게)

필요한 것: Python 3.9+, Pillow, numpy, onnxruntime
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
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from PIL import Image, ImageOps

import food_photo

BLOG = 'thehanbang0157'
SITE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))  # thehanbang/
DATA = os.path.join(SITE, 'meals.js')
IMG_DIR = os.path.join(SITE, 'img', 'meals')
KEEP_DAYS = 40      # 사이트에 남겨 둘 최근 기록 수 (오래된 건 사진째 뺀다. 원본은 블로그에 있음)
RECHECK = 3         # 가장 최근 글 몇 개는 매번 다시 읽는다 (글을 올린 뒤 고친 경우)
RETRY_DAYS = 14     # 사진이 빠진 날은 이만큼 지날 때까지 매번 다시 찾는다
WARN_DAYS = 7       # 이 안의 글에서 이상한 점이 있으면 알린다
SINCE = '2026-08-26'  # 이날부터 '하루 소개' 글 모양이 같다. 그 전 글은 식판 사진을 잘못 잡아서 안 쓴다
WIDTH = 760         # 저장할 사진 가로 크기
UA = ('Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 '
      '(KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1')
WEEKDAY = '월화수목금토일'
NAME = {'L': '점심', 'D': '저녁', 'S': '간식'}
RULES = 1           # 사진 고르는 방법(pick_photos)을 바꾸면 1 올린다 → 최근 글을 다시 고른다
HEADER = ('// 자동으로 만들어지는 파일이에요 — tools/update_meals.py가 네이버 블로그에서 가져와 씁니다.\n'
          '// 손으로 고쳐도 되지만, 최근 3일치는 다음 갱신 때 블로그 내용으로 다시 덮어써져요.\n')


def get(url, referer=None):
    headers = {'User-Agent': UA}
    if referer:
        headers['Referer'] = referer
    for wait in (2, 5, None):  # 잠깐 끊긴 것 때문에 사진이 빠지지 않게 세 번까지
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=headers), timeout=30) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code < 500 and e.code != 429 or wait is None:
                raise
        except OSError:
            if wait is None:
                raise
        time.sleep(wait)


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
def post_day(title, pub):
    """(글이 말하는 날, 제목에 날짜가 있는가). pub = 글을 올린 시각(한국 시간)

    제목에 날짜가 없으면 올린 날로 본다(새벽~오전 9시 전에 올렸으면 전날). 2026-12-25 글이 날짜 없이 올라와 식단이 빠졌다.
    12월 31일 글을 1월 1일에 올리면 해가 하나 앞이다."""
    m = re.search(r'(\d{1,2})월\s*(\d{1,2})일', title)
    if m:
        for year in (pub.year, pub.year - 1):
            try:
                day = datetime.date(year, int(m.group(1)), int(m.group(2)))
            except ValueError:
                continue
            if (day - pub.date()).days <= 7:
                return day, True
    return (pub - datetime.timedelta(hours=9)).date(), False


def rss_posts():
    """[(logNo, date, 제목에 날짜가 있는가)] 최신순"""
    s = get(f'https://rss.blog.naver.com/{BLOG}.xml').decode('utf-8', 'replace')
    out = []
    for item in re.findall(r'<item>(.*?)</item>', s, re.S):
        title = html.unescape(re.sub(r'<!\[CDATA\[|\]\]>', '', re.search(r'<title>(.*?)</title>', item, re.S).group(1)))
        link = re.search(r'<link>(.*?)</link>', item, re.S).group(1)
        pub = re.search(r'<pubDate>(.*?)</pubDate>', item, re.S).group(1)
        log = re.search(r'/(\d{9,})', link)
        if log:
            out.append((log.group(1), *post_day(title, email.utils.parsedate_to_datetime(pub.strip()))))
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


def meal_rows(comps):
    """[(본문 칸 번호, [끼니, …])], {끼니: 메뉴 글} — 사진 순서를 맞추려고 아침(B)과 두 번째 간식(X)도 센다"""
    blocks, texts = [], {}
    for i, c in enumerate(comps):
        if c['t'] != 'text':
            continue
        kinds = []
        for line in c['v'].split('\n'):
            m = MEAL_LINE.match(line)
            if not m:
                continue
            k = meal_kind(m.group(1))
            if k in texts:
                k = 'X'
            texts[k] = m.group(2).strip()
            kinds.append(k)
        if kinds:
            blocks.append((i, kinds))
    return blocks, texts


def score_photos(comps):
    """{사진 주소: 내용 점수 | None(블로그엔 있는데 서버가 못 받음)} — 글 안의 모든 사진"""
    food_photo.load()  # 모델을 못 받으면 여기서 멈춘다 (사진 문제와 섞이지 않게)
    srcs = [x for c in comps if c['t'] == 'img' for x in c['v']]

    def fetch(src):
        try:
            return get(src + '?type=w400', referer='https://blog.naver.com/')
        except Exception:
            return None
    with ThreadPoolExecutor(4) as pool:
        raws = list(pool.map(fetch, srcs))
    out = {}
    for src, raw in zip(srcs, raws):
        try:
            out[src] = None if raw is None else food_photo.score(raw)
        except OSError:  # 그림이 아닌 파일
            out[src] = None
    return out


def food_runs(comps, scores):
    """이어진 음식 사진끼리 묶는다: [{'from': 첫 칸, 'to': 끝 칸, 'v': [주소…]}]. 글이나 음식 아닌 사진이 끼면 끊는다.
    못 받은 사진은 음식일 수도 있으니 묶음에 넣어 둔다(자리만 세고 싣지는 않는다)."""
    runs, cur = [], None
    for i, c in enumerate(comps):
        if c['t'] != 'img':
            cur = None
            continue
        for src in c['v']:
            s = scores.get(src)
            if s is not None and not food_photo.is_food(s):
                cur = None
                continue
            if cur is None:
                cur = {'from': i, 'to': i, 'v': []}
                runs.append(cur)
            cur['to'] = i
            cur['v'].append(src)
    return runs


def near(comps, run, i):
    """이 묶음이 i번째 글 칸 바로 앞이나 바로 뒤인가 (사이에 다른 글이 없는가)"""
    lo, hi = (run['to'], i) if run['to'] < i else (i, run['from'])
    return all(c['t'] == 'img' for c in comps[lo + 1:hi])


def match(kinds, srcs, scores):
    """끼니 줄 수와 사진 수가 같을 때 짝짓기: 식판 점수가 높은 사진이 점심·저녁, 나머지가 아침·간식 (각각 글 순서대로).
    사진 순서가 줄 순서와 다른 날(12.10 점심·저녁·간식)도 맞는다. 못 받은 사진이 섞이면 줄 순서대로."""
    if any(scores[x] is None for x in srcs):
        return dict(zip(kinds, srcs))
    mains = [k for k in kinds if k in 'LD']
    trays = sorted(srcs, key=lambda x: -scores[x]['tray'])[:len(mains)]
    trays = [x for x in srcs if x in trays]
    rest = [x for x in srcs if x not in trays]
    return dict(zip(mains, trays)) | dict(zip([k for k in kinds if k not in 'LD'], rest))


def pick_photos(comps, scores):
    """{끼니: 사진 주소}. 확실한 것부터 차례로 보고, 끝까지 확실하지 않으면 비워 둔다."""
    blocks, _ = meal_rows(comps)
    runs = food_runs(comps, scores)
    if not blocks:
        return {}
    kinds = [k for _, ks in blocks for k in ks]
    trays = lambda r: sum((scores[x] or {}).get('tray', 0) for x in r['v'])
    # 1) 메뉴 글 바로 앞이나 뒤에 끼니 수와 똑같은 음식 사진 묶음
    if len(blocks) == 1:
        fit = [r for r in runs if len(r['v']) == len(kinds) and near(comps, r, blocks[0][0])]
        if fit:
            return match(kinds, max(fit, key=trays)['v'], scores)
    # 2) 메뉴 글이 끼니마다 나뉜 날: 모든 끼니 글의 같은 쪽(앞 또는 뒤)에 짝이 맞는 묶음
    else:
        for before in (True, False):
            got = {}
            for i, ks in blocks:
                r = [r for r in runs if len(r['v']) == len(ks) and near(comps, r, i) and (r['to'] < i) == before]
                if r:
                    got |= match(ks, r[0]['v'], scores)
            if len(got) == len(kinds):
                return got
    # 3) 사진이 메뉴와 떨어져 있는 날: 끼니 수와 똑같은 묶음이 글 전체에 하나뿐이고 식판 수도 맞을 때
    mains = [k for k in kinds if k in 'LD']
    is_tray = lambda x: (scores[x] or {}).get('tray', 0) >= .9
    fit = [r for r in runs if len(r['v']) == len(kinds) and sum(map(is_tray, r['v'])) == len(mains) > 0]
    if len(fit) == 1:
        return match(kinds, fit[0]['v'], scores)
    # 4) 아침이나 간식 사진만 빠진 날: 뚜렷한 식판 사진이 점심·저녁 수와 같으면 식판만
    found = [x for r in runs for x in r['v'] if is_tray(x)]
    if mains and len(found) == len(mains):
        return dict(zip(mains, found))
    return {}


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


def signature(comps):
    """글 내용의 지문. 같은 글을 다시 볼 필요가 있는지 판단한다 (사진 고르는 방법을 바꾸면 RULES를 올린다)"""
    return hashlib.md5(json.dumps([RULES, [c['v'] for c in comps]], ensure_ascii=False).encode()).hexdigest()[:10]


def missing(entry):
    """사진이 없는 끼니"""
    return [k for k in 'LSD' if k in entry and not entry[k].get('img')]


def build_entry(log, day, old=None):
    """(넣을 내용 | None, 이상한 점 | None)"""
    page = get(f'https://m.blog.naver.com/PostView.naver?blogId={BLOG}&logNo={log}').decode('utf-8', 'replace')
    comps = components(page)
    if not comps:
        return None, '글 본문을 읽지 못했어요. 블로그 화면 구조가 바뀐 것 같아요.'
    sig = signature(comps)
    if old and old.get('sig') == sig and not missing(old):
        return old, None  # 글도 그대로고 사진도 다 있다
    _, texts = meal_rows(comps)
    found = {k: ({'t': tidy_snack(t)[:40]} if k == 'S' else {'m': menu_list(t)}) for k, t in texts.items() if k in 'LSD'}
    by_place = {} if found else extract(comps)  # 끼니 줄이 없는 글: 예전 방법으로 메뉴와 사진 자리를 읽는다
    found = found or {k: {x: v for x, v in f.items() if x != 'src'} for k, f in by_place.items()}
    if 'L' not in found and 'D' not in found:
        meal_talk = any(c['t'] == 'text' and re.search(r'오늘의\s*식단|(?:점심|저녁)[^\n]{0,8}[:：]', c['v']) for c in comps)
        return None, ('식단 이야기는 있는데 메뉴를 읽지 못했어요. 글 쓰는 모양이 바뀐 것 같아요.' if meal_talk else None)

    trouble, scores = None, {}
    try:
        scores = score_photos(comps)
    except Exception as e:  # 모델을 못 받은 때 등. 사진 없이 메뉴만 싣고 다음에 다시 한다
        trouble = f'사진을 가려내는 프로그램이 돌지 않았어요 ({type(e).__name__}).'
        print(f'사진 판별 실패 {log}: {e}', file=sys.stderr)
    if by_place:
        photos = {k: f['src'] for k, f in by_place.items() if scores.get(f['src']) and food_photo.is_food(scores[f['src']])}
    else:
        photos = pick_photos(comps, scores) if scores else {}

    entry = {'d': f'{day.month}.{day.day:02d}', 'w': WEEKDAY[day.weekday()], 'ymd': day.isoformat(), 'log': log, 'sig': sig}
    stem = f'{day.month:02d}{day.day:02d}'
    for kind, word in (('L', 'lunch'), ('D', 'dinner'), ('S', 'snack')):
        if kind not in found:
            continue
        entry[kind] = found[kind]
        name = f'{stem}-{word}.jpg'
        if photos.get(kind) and scores.get(photos[kind]):
            try:
                entry[kind] |= {'img': f'img/meals/{name}', 'wh': save_photo(photos[kind], name)}
            except Exception as e:
                print(f'사진 못 받음 {name}: {e}', file=sys.stderr)
        # 이번에 사진을 못 정한 끼니는 전에 넣어 둔 사진을 그대로 둔다
        # (2026-12-17 글 사진은 블로그엔 보이지만 해외 서버(Actions)에선 404라 맥에서 받아 손으로 넣었다)
        had = (old or {}).get(kind, {})
        if not entry[kind].get('img') and had.get('img') and os.path.exists(os.path.join(SITE, had['img'].split('?')[0])):
            entry[kind] |= {'img': had['img'], 'wh': had['wh']}

    gone = [k for k in missing(entry) if k in 'LD']
    if gone and not trouble:
        food = sum(1 for s in scores.values() if s and food_photo.is_food(s))
        lost = sum(1 for s in scores.values() if s is None)
        trouble = ' '.join(filter(None, [
            '·'.join(NAME[k] for k in gone) + ' 사진을 못 넣었어요.',
            f'블로그에는 있는데 서버가 못 받은 사진이 {lost}장이에요. 한국에서 브라우저로 받아 손으로 넣어야 해요.' if lost else '',
            f'글에서 음식으로 보이는 사진은 {food}장이에요.']))
    return entry, (trouble if gone else None)


def report(problems):
    """이상한 점을 파일로 남긴다 (없으면 빈 파일). Actions가 읽어 GitHub 이슈를 열고 닫는다"""
    for day, log, what in problems:
        print(f'확인 필요 {day}: {what}', file=sys.stderr)
    path = os.environ.get('MEALS_REPORT')
    if path:
        with open(path, 'w', encoding='utf-8') as f:
            for day, log, what in problems:
                f.write(f'- **{day}** {what} [블로그 글](https://blog.naver.com/{BLOG}/{log})\n')


def main():
    meals = load()
    by_log = {m['log']: m for m in meals}
    today = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).date()
    # 날짜 없는 제목은 최근 글만 본다 (안내문·칼럼이 많고, 끼니 줄이 있을 때만 식단으로 친다)
    posts, undated = [], set()
    for log, day, dated in rss_posts():
        if day.isoformat() >= SINCE and (dated or log in by_log or (today - day).days <= RETRY_DAYS):
            posts.append((log, day))
            if not dated:
                undated.add(log)
    if len(meals) >= KEEP_DAYS:  # 이미 사이트에서 빠진 오래된 날은 다시 읽지 않는다
        oldest = min(m['ymd'] for m in meals)
        posts = [(log, day) for log, day in posts if day.isoformat() >= oldest]
    todo = [(log, day) for k, (log, day) in enumerate(posts)
            if k < RECHECK or log not in by_log or (missing(by_log[log]) and (today - day).days <= RETRY_DAYS)]
    print('블로그 최근 글', ', '.join(day.isoformat() for _, day in posts[:3]))  # 글이 늦게 보인 건지 못 읽은 건지 나중에 알 수 있게
    problems = []
    for log, day in todo:
        old = by_log.get(log)
        try:
            entry, trouble = build_entry(log, day, old)
        except Exception as e:  # 한 글이 실패해도 나머지는 계속
            entry, trouble = None, f'글을 처리하다 멈췄어요 ({type(e).__name__}: {e}).'
        if log in undated and entry and not old and any(m['ymd'] == entry['ymd'] for m in by_log.values()):
            continue  # 그날 식단은 날짜를 적은 다른 글에서 이미 넣었다
        if log in undated and not entry:
            continue  # 식단이 없는 안내문·칼럼
        if trouble and (today - day).days <= WARN_DAYS:
            problems.append((day.isoformat(), log, trouble))
        if entry:
            by_log[log] = entry
            print(('그대로' if entry is old else '다시 확인' if old else '새로 추가'), entry['ymd'],
                  ', '.join(NAME[k] + ('' if entry[k].get('img') else '(사진 없음)') for k in 'LSD' if k in entry))
    if not posts:  # 여기까지 비어 있으면 글 목록 자체를 못 읽은 것
        problems.append((today.isoformat(), '', '블로그 글 목록(RSS)에서 날짜 있는 글을 하나도 못 찾았어요.'))
    report(problems)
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
