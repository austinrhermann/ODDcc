"""Cut web textures and screens out of the REF art (source of truth).

  python3 tools/process_textures.py

Writes to public/assets/textures and public/assets/screens.
"""
import os
import numpy as np
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
REF = os.path.join(ROOT, "REF")
TEX = os.path.join(REF, "textures")
OUT_T = os.path.join(ROOT, "public", "assets", "textures")
OUT_S = os.path.join(ROOT, "public", "assets", "screens")
os.makedirs(OUT_T, exist_ok=True)
os.makedirs(OUT_S, exist_ok=True)


def load(path):
    return Image.open(path).convert("RGBA")


def save_jpg(im, name, q=85, out=OUT_T):
    p = os.path.join(out, name)
    im.convert("RGB").save(p, quality=q, optimize=True)
    print("wrote", p, os.path.getsize(p) // 1024, "KB")


def save_png(im, name, out=OUT_T):
    p = os.path.join(out, name)
    im.save(p, optimize=True)
    print("wrote", p, os.path.getsize(p) // 1024, "KB")


def straighten_strip(im, x0, x1, y0, y1, out_w=256, bg_thresh=248):
    """The highway atlas paints the road as a curvy UV island. Walk it row by row and resample
    each row between its left/right edges, producing a straight, tileable strip."""
    a = np.asarray(im).astype(np.float32)
    rows = []
    for y in range(y0, y1):
        row = a[y, x0:x1]
        rgb = row[:, :3]
        mask = (row[:, 3] > 128) & ~(rgb.min(axis=1) > bg_thresh)
        idx = np.nonzero(mask)[0]
        if len(idx) < 20:
            continue
        l, r = idx[0], idx[-1]
        xs = np.linspace(l, r, out_w)
        xi = np.clip(xs.astype(int), 0, len(row) - 2)
        f = (xs - xi)[:, None]
        rows.append(rgb[xi] * (1 - f) + rgb[xi + 1] * f)
    arr = np.stack(rows).astype(np.uint8)
    return Image.fromarray(arr, "RGB")


def make_tileable_v(im, blend=64):
    """Cross-fade the top and bottom so the strip repeats along its length."""
    a = np.asarray(im).astype(np.float32)
    h = a.shape[0]
    top = a[:blend]
    bot = a[h - blend:]
    w = np.linspace(0, 1, blend)[:, None, None]
    a[:blend] = bot * (1 - w) + top * w
    a = a[: h - blend]
    return Image.fromarray(a.astype(np.uint8), "RGB")


def black_to_alpha(im, thresh=40):
    a = np.asarray(im.convert("RGBA")).astype(np.float32)
    lum = a[..., :3].max(axis=2)
    a[..., 3] = np.clip((lum - thresh) * 4, 0, 255)
    return Image.fromarray(a.astype(np.uint8), "RGBA")


# --- Road surface: straighten the left-most painted road strip of the highway atlas ---
hw = load(os.path.join(TEX, "Highways-Color_v2.png"))
road = straighten_strip(hw, 0, 400, 180, 1990)
road = make_tileable_v(road.resize((256, 2048), Image.LANCZOS))
save_jpg(road.resize((256, 1024), Image.LANCZOS), "road.jpg")

# Second road strip (different cracks/patches) for variety
road2 = straighten_strip(hw, 400, 790, 270, 1990)
road2 = make_tileable_v(road2.resize((256, 2048), Image.LANCZOS))
save_jpg(road2.resize((256, 1024), Image.LANCZOS), "road2.jpg")


# --- Barrier / concrete side: long vertical strips on the right of the atlas ---
barrier = hw.crop((1530, 100, 1598, 2000)).convert("RGB")
save_jpg(make_tileable_v(barrier.resize((64, 1024), Image.LANCZOS), 48), "barrier.jpg")
side = hw.crop((1650, 180, 1716, 2000)).convert("RGB")
save_jpg(make_tileable_v(side.resize((64, 1024), Image.LANCZOS), 48), "concrete_side.jpg")

# --- Ground (overgrown) ---
ground = load(os.path.join(TEX, "Ground-Color_v2.png")).crop((40, 40, 1960, 1960))
save_jpg(ground.resize((1024, 1024), Image.LANCZOS), "ground.jpg")

# --- Hanging moss: five painted strands, cropped into equal-width bands for deck-edge curtains ---
moss = load(os.path.join(TEX, "hanging_moss.png")).crop((40, 20, 1960, 1400))
save_png(moss.resize((640, 460), Image.LANCZOS), "hanging_moss.png")

# --- Building facades + windows + exit sign ---
bld = load(os.path.join(TEX, "Buildings-Color_v2.png"))
win = load(os.path.join(TEX, "Windows,_Water_Tower,_SIgns-Color_v2.png"))
panel = win.crop((30, 340, 320, 480)).convert("RGB")


def fill_windows(facade):
    """Facade windows are left white in the atlas; fill them with REF window panels."""
    f = np.asarray(facade.convert("RGB")).astype(np.int32)
    mask = f.min(axis=2) > 246
    p = np.asarray(panel.resize((facade.width // 4 + 1, facade.height // 6 + 1)))
    tiled = np.tile(p, (7, 5, 1))[: f.shape[0], : f.shape[1]]
    f[mask] = tiled[mask]
    return Image.fromarray(f.astype(np.uint8), "RGB")


facade_a = fill_windows(bld.crop((80, 860, 820, 1790)))
save_jpg(facade_a.resize((512, 640), Image.LANCZOS), "facade_a.jpg")
facade_b = fill_windows(bld.crop((1140, 990, 1660, 1990)))
save_jpg(facade_b.resize((512, 1024), Image.LANCZOS), "facade_b.jpg")
facade_c = fill_windows(bld.crop((870, 270, 1385, 935)))
save_jpg(facade_c.resize((512, 640), Image.LANCZOS), "facade_c.jpg")
save_jpg(bld.crop((560, 860, 830, 1700)).resize((256, 768), Image.LANCZOS), "facade_plain.jpg")
save_jpg(win.crop((30, 954, 352, 1166)).resize((512, 337), Image.LANCZOS), "exit_sign.jpg", q=90)
save_jpg(win.crop((30, 1224, 322, 2016)).resize((256, 512), Image.LANCZOS), "wood.jpg")
save_png(win.crop((380, 1380, 700, 1700)).resize((256, 256), Image.LANCZOS), "tank_roof.png")

# --- Phone HUD pieces from the packed UI.png (extracted by the Blender export step) ---
ui_path = os.path.join(ROOT, "tools", "cache", "UI.png")
if os.path.exists(ui_path):
    ui = Image.open(ui_path).convert("RGB")
    save_png(black_to_alpha(ui.crop((300, 1650, 800, 1790))), "ui_logo.png")
    save_png(black_to_alpha(ui.crop((470, 70, 660, 290))), "ui_arrow.png")

# --- Screens ---
def screen(name, out, w=1920, q=82, black_below=None):
    im = Image.open(os.path.join(REF, name)).convert("RGB")
    if black_below:  # paint out what the game draws itself (the start screen's buttons)
        im.paste((0, 0, 0), (0, int(im.height * black_below), im.width, im.height))
    s = w / im.width
    im = im.resize((w, int(im.height * s)), Image.LANCZOS)
    save_jpg(im, out, q=q, out=OUT_S)


screen("loadingscreen_v2.png", "loading.jpg")
screen("deathscreen.png", "death.jpg")
screen("highway_ref.jpg", "highway.jpg")
# v2 has no title or buttons painted on: the game draws the ODDcc title and its buttons itself
screen("startscreen_v2.png", "start.jpg")
screen("2Dbackground.png", "backdrop.jpg", w=1600)
