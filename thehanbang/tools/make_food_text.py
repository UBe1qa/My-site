#!/usr/bin/env python3
"""food_photo_text.json 다시 굽기 (설명 문장을 바꿀 때만 손으로 돌린다. Actions는 쓰지 않는다)

  pip install onnxruntime numpy tokenizers
  python3 make_food_text.py <text_model_quantized.onnx> <tokenizer.json>
두 파일은 food_photo.py에 적힌 모델과 같은 곳(Xenova/clip-vit-base-patch32)에 있다.
"""
import json
import os
import sys

import numpy as np
import onnxruntime as ort
from tokenizers import Tokenizer

PROMPTS = {
    'tray': ['a photo of a white cafeteria food tray with rice, soup and side dishes',
             'a school lunch tray with compartments of korean food',
             'a korean meal of rice, soup, kimchi and side dishes on a white plastic tray'],
    'snack': ['a photo of cups of tea and snacks on a tray', 'small bowls of fruit on a table',
              'plates of bread, rice cake and a drink', 'many small bowls with snacks prepared on a serving tray'],
    'porridge': ['bowls of porridge with spoons', 'white bowls of soup on a tray'],
    'people': ['a photo of elderly people sitting at tables', 'a photo of a person',
               'a group of seniors exercising indoors', 'an old woman holding a craft'],
    'craft': ['a drawing colored with pencils', 'paper crafts on a table', 'hands making a craft',
              'toys and exercise equipment', 'a poster with text'],
}

model, tok = ort.InferenceSession(sys.argv[1]), Tokenizer.from_file(sys.argv[2])
out = {}
for kind, prompts in PROMPTS.items():
    vs = []
    for p in prompts:
        v = model.run(None, {'input_ids': np.array([tok.encode(p).ids], np.int64)})[0][0]
        vs.append([round(float(x), 5) for x in v / np.linalg.norm(v)])
    out[kind] = {'p': prompts, 'v': vs}
path = os.path.join(os.path.dirname(os.path.abspath(__file__)), 'food_photo_text.json')
json.dump(out, open(path, 'w', encoding='utf-8'), separators=(',', ':'))
print(path, os.path.getsize(path))
