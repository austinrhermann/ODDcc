#!/usr/bin/env python3
"""Packs the PSX Style Cars pack (GGBot, ggbot.itch.io) into what the game loads:
public/assets/cars/cars.json (each car as plain triangles: positions in the pack's units, uvs in
its own 128 px skin) and public/assets/cars/cars.png (every paint of every car, one 136 px cell
each, the 128 px skin in the middle with its edge pixels pulled out 4 px so nothing bleeds in from
the next cell). vehicles.js scales, turns and places them.

    python3 tools/build_cars.py <unzipped pack folder>
"""
import json, os, sys
from PIL import Image

SRC = sys.argv[1]
OUT = os.path.join(os.path.dirname(__file__), '..', 'public', 'assets', 'cars')
CELL, PAD, COLS = 136, 4, 7

# model: (obj, [skins]). Car 07, the 1930s car (the owner's two old cars are its brown and blue
# paints), is left out on purpose, and so are the snow paints: the freeway is tropical. The wheels
# are already on the cars; the loose Wheel model isn't needed.
CARS = {
    'car1': ('Car 01/Car.obj', ['car.png', 'car_blue.png', 'car_gray.png', 'car_red.png']),
    'car2': ('Car 02/Car2.obj', ['car2.png', 'car2_black.png', 'car2_red.png']),
    'car3': ('Car 03/Car3.obj', ['car3.png', 'car3_red.png', 'car3_yellow.png']),
    'car4': ('Car 04/Car4.obj', ['car4.png', 'car4_grey.png', 'car4_lightgrey.png', 'car4_lightorange.png']),
    'car5': ('Car 05/Car5.obj', ['car5.png', 'car5_green.png', 'car5_grey.png']),
    'police': ('Car 05/Car5_Police.obj', ['car5_police.png', 'car5_police_la.png']),
    'taxi': ('Car 05/Car5_Taxi.obj', ['car5_taxi.png']),
    'car6': ('Car 06/Car6.obj', ['car6.png']),
    'car8': ('Car 08/Car8.obj', ['Car8.png', 'Car8_grey.png', 'Car8_mail.png', 'Car8_purple.png']),
}


def load_obj(path):
    v, vt, tris = [], [], []
    for line in open(path):
        p = line.split()
        if not p: continue
        if p[0] == 'v': v.append([float(x) for x in p[1:4]])
        elif p[0] == 'vt': vt.append([float(x) for x in p[1:3]])
        elif p[0] == 'f':
            idx = [(int(a.split('/')[0]) - 1, int(a.split('/')[1]) - 1) for a in p[1:]]
            for i in range(1, len(idx) - 1): tris.append((idx[0], idx[i], idx[i + 1]))
    pos, uv = [], []
    for t in tris:
        for vi, ti in t:
            pos += [round(c, 4) for c in v[vi]]
            uv += [round(c, 4) for c in vt[ti]]
    return pos, uv


skins = []
out = {'cell': CELL, 'pad': PAD, 'cols': COLS, 'cars': {}}
for name, (obj, files) in CARS.items():
    pos, uv = load_obj(os.path.join(SRC, obj))
    cells = []
    for f in files:
        cells.append(len(skins))
        skins.append(Image.open(os.path.join(SRC, os.path.dirname(obj), f)).convert('RGB'))
    out['cars'][name] = {'pos': pos, 'uv': uv, 'skins': cells, 'size': skins[cells[0]].size}

rows = (len(skins) + COLS - 1) // COLS
atlas = Image.new('RGB', (COLS * CELL, rows * CELL))
for i, im in enumerate(skins):
    s = im.size[0]
    tile = im.resize((s + 2 * PAD, s + 2 * PAD), Image.NEAREST)
    tile.paste(im, (PAD, PAD))
    for k in range(PAD):  # pull the edge pixels outward
        tile.paste(im.crop((0, 0, s, 1)), (PAD, k)); tile.paste(im.crop((0, s - 1, s, s)), (PAD, s + PAD + k))
    col = tile.crop((PAD, 0, PAD + 1, s + 2 * PAD)); cor = tile.crop((s + PAD - 1, 0, s + PAD, s + 2 * PAD))
    for k in range(PAD): tile.paste(col, (k, 0)); tile.paste(cor, (s + PAD + k, 0))
    atlas.paste(tile, ((i % COLS) * CELL, (i // COLS) * CELL))
out['w'], out['h'] = atlas.size
os.makedirs(OUT, exist_ok=True)
atlas.save(os.path.join(OUT, 'cars.png'), optimize=True)
json.dump(out, open(os.path.join(OUT, 'cars.json'), 'w'), separators=(',', ':'))
print(len(skins), 'skins,', atlas.size, {k: len(c['pos']) // 9 for k, c in out['cars'].items()}, 'triangles')
