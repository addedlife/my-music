# Builds every app icon from the MusicMan avatar (1024x1024).  usage: python3 scripts/make-icons-from-avatar.py avatar.jpg public/
import sys
from PIL import Image, ImageDraw
src, out = sys.argv[1], sys.argv[2].rstrip('/') + '/'
av = Image.open(src).convert('RGB')
S = 4

def rounded_tile(size):
    """The avatar's coloured rounded square with transparent corners (for 'any' icons and the favicon)."""
    t = av.crop((40, 40, 984, 984)).resize((size * S, size * S), Image.LANCZOS).convert('RGBA')
    m = Image.new('L', t.size, 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, t.size[0] - 1, t.size[1] - 1), radius=int(t.size[0] * 0.212), fill=255)
    t.putalpha(m)
    return t.resize((size, size), Image.LANCZOS)

def full_bleed(size):
    """Opaque square filled edge to edge with the tile colours (apple-touch-icon: iOS rounds it itself)."""
    return av.crop((110, 110, 914, 914)).resize((size, size), Image.LANCZOS).convert('RGB')

def maskable(size):
    """Glyph kept inside the central 80% safe zone; the gradient continues outward to the edges."""
    base = av.crop((110, 110, 914, 914))
    w = base.size[0]
    # gradient background from the four inner corners of the tile
    px = lambda x, y: base.getpixel((x, y))
    c = [px(24, 24), px(w - 25, 24), px(24, w - 25), px(w - 25, w - 25)]
    grad = Image.new('RGB', (2, 2)); grad.putdata([c[0], c[1], c[2], c[3]])
    bg = grad.resize((size, size), Image.BILINEAR)
    inner = int(size * 0.80)
    bg.paste(base.resize((inner, inner), Image.LANCZOS), ((size - inner) // 2, (size - inner) // 2))
    return bg

rounded_tile(192).save(out + 'icon-192.png')
rounded_tile(512).save(out + 'icon-512.png')
maskable(512).save(out + 'icon-maskable-512.png')
full_bleed(180).save(out + 'apple-touch-icon.png')
rounded_tile(32).save(out + 'favicon-32.png')
rounded_tile(256).save(out + 'favicon.ico', sizes=[(16, 16), (32, 32), (48, 48)])
print('ok')
