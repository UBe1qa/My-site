"""사진 내용을 보고 '음식인지, 사람·활동 사진인지' 가린다 (더한방 식단 자동 업데이트용).

왜: 블로그 글에서 식판 사진이 놓이는 자리는 자꾸 바뀐다(글 뒤 → 글 앞 → 다시 글 뒤). 자리로만 찾으면
바뀔 때마다 사진이 빠지거나 사람 사진이 식판 칸에 들어간다. 그래서 사진 자체를 본다.

공개 모델 CLIP(ViT-B/32, 양자화 onnx 89MB)이 사진과 짧은 영어 설명(food_photo_text.json)을 견줘
tray(식판)·snack(간식)·porridge(죽)·people(사람)·craft(활동)의 몫(합 1)을 준다. 돈은 안 든다.
모델은 처음 한 번 받아 ~/.cache/thehanbang 에 두고(Actions는 캐시), 내용 지문이 맞을 때만 쓴다.
2026-12-24 블로그 글 42개(사진 약 1,190장)로 시험해 고른 방법이다. 설명 문장을 바꾸면 make_food_text.py 로 다시 굽는다.
"""
import hashlib
import io
import json
import os
import urllib.request

from PIL import Image, ImageOps

REV = '6b7c523703ae26e39be4b03774966f8571c7f523'
MODEL_URL = f'https://huggingface.co/Xenova/clip-vit-base-patch32/resolve/{REV}/onnx/vision_model_quantized.onnx'
MODEL_SHA = '583fd1110a514667812fee7d684952aaf82a99b959760c8d7dca7e0ab9839299'
MODEL = os.path.join(os.path.expanduser('~'), '.cache', 'thehanbang', 'clip-vit-b32-vision-q.onnx')
TEXT = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'food_photo_text.json')

_ready = None


def load():
    global _ready
    if _ready:
        return _ready
    import numpy as np
    import onnxruntime as ort
    data = open(MODEL, 'rb').read() if os.path.exists(MODEL) else b''
    if hashlib.sha256(data).hexdigest() != MODEL_SHA:
        with urllib.request.urlopen(MODEL_URL, timeout=120) as r:
            data = r.read()
        if hashlib.sha256(data).hexdigest() != MODEL_SHA:
            raise RuntimeError('사진 판별 모델의 내용 지문이 다르다')
        os.makedirs(os.path.dirname(MODEL), exist_ok=True)
        with open(MODEL + '.part', 'wb') as f:
            f.write(data)
        os.replace(MODEL + '.part', MODEL)
    text = json.load(open(TEXT, encoding='utf-8'))
    kinds = list(text)
    _ready = (np, ort.InferenceSession(data), kinds, [np.array(text[k]['v'], np.float32) for k in kinds])
    return _ready


def score(raw):
    """사진 파일 내용(bytes) → {'tray': 0.99, 'snack': …, 'porridge': …, 'people': …, 'craft': …}"""
    np, session, kinds, text = load()
    im = ImageOps.exif_transpose(Image.open(io.BytesIO(raw))).convert('RGB')
    im = ImageOps.fit(im, (224, 224), Image.BICUBIC)
    mean = np.array([.48145466, .4578275, .40821073], np.float32)
    std = np.array([.26862954, .26130258, .27577711], np.float32)
    x = ((np.asarray(im, np.float32) / 255 - mean) / std).transpose(2, 0, 1)[None]
    v = session.run(None, {'pixel_values': x})[0][0]
    v = v / np.linalg.norm(v)
    s = np.array([(t @ v).max() for t in text])
    p = np.exp(100 * (s - s.max()))
    p = p / p.sum()
    return {k: round(float(a), 3) for k, a in zip(kinds, p)}


def is_food(s):
    """음식만 있는 사진인가. 사람이나 행사장이 섞이면 음식이 있어도 쓰지 않는다.
    기준 .9: 2026-12-24까지 실제 식단 사진은 모두 .95 이상이었고, 과일 상 뒤에 어르신이 앉은 생신잔치 사진은 .68~.84였다"""
    return s['tray'] + s['snack'] + s['porridge'] >= .9
