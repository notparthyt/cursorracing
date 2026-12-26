"""Create CursorRacing press and launcher artwork from the prepared gameplay photos."""
from pathlib import Path
import base64
import io
from PIL import Image, ImageDraw, ImageFont, ImageOps

root = Path(__file__).resolve().parents[2]
press = root / "public/press"
art = press / "launcher"
art.mkdir(parents=True, exist_ok=True)
mark = Image.open(root / "public/branding/cursor-racing-logo.png").convert("RGBA")
photo = Image.open(press / "screenshots/interlagos-grid.jpg").convert("RGB")
home = root / "public/home"
home.mkdir(parents=True, exist_ok=True)
for width in [960, 1600, 2560]:
    hero = ImageOps.fit(photo, (width, round(width * 9 / 16)), method=Image.Resampling.LANCZOS)
    hero.save(home / f"hero-{width}.webp", quality=86, method=6)

def font(n):
    for p in ["C:/Windows/Fonts/arialbd.ttf", "/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf"]:
        try:
            return ImageFont.truetype(p, n)
        except OSError:
            pass
    return ImageFont.load_default(size=n)

def lockup():
    im = Image.new("RGBA", (1280, 190))
    m = mark.copy()
    m.thumbnail((260, 130), Image.Resampling.LANCZOS)
    im.alpha_composite(m, (8, (190 - m.height) // 2))
    d = ImageDraw.Draw(im)
    d.text((295, 22), "Cursor", font=font(104), fill="white")
    width = d.textlength("Cursor", font=font(104))
    d.text((295 + width, 22), "Racing", font=font(104), fill=(237, 28, 36))
    return im

logo = lockup()
logo.save(art / "cursorracing-logo-1280.png")
buf = io.BytesIO()
logo.save(buf, format="PNG")
encoded = base64.b64encode(buf.getvalue()).decode()
(art / "cursorracing-logo.svg").write_text(
    f'<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="190" viewBox="0 0 1280 190"><image width="1280" height="190" href="data:image/png;base64,{encoded}"/></svg>',
    encoding="utf-8")
for name, dims in [("cover-600x900", (600, 900)), ("header-920x430", (920, 430)),
                   ("hero-3840x1240", (3840, 1240))]:
    im = ImageOps.fit(photo, dims, method=Image.Resampling.LANCZOS)
    if name != "hero-3840x1240":
        shade = Image.new("RGBA", dims, (0, 0, 0, 0))
        draw = ImageDraw.Draw(shade)
        for y in range(dims[1] // 2):
            draw.line((0, dims[1]-1-y, dims[0], dims[1]-1-y), fill=(6, 8, 13, int(230 * (1-y/(dims[1]//2)))))
        im = Image.alpha_composite(im.convert("RGBA"), shade)
        l = logo.copy()
        l.thumbnail((int(dims[0]*0.86), int(dims[1]*0.19)), Image.Resampling.LANCZOS)
        im.alpha_composite(l, ((dims[0]-l.width)//2, dims[1]-l.height-int(dims[1]*0.06)))
    im.convert("RGB").save(art / ("cursorracing-" + name + ".jpg"), quality=92, optimize=True)
banner = Image.new("RGB", (2560, 720), (9, 11, 16))
large = logo.copy()
large.thumbnail((1700, 330), Image.Resampling.LANCZOS)
banner.paste(large, ((2560-large.width)//2, (720-large.height)//2), large)
banner.save(press / "banner.png", optimize=True)
icon = Image.open(root / "public/branding/cursor-racing-icon-512.png").convert("RGBA")
for n in [256, 512]:
    icon.resize((n, n), Image.Resampling.LANCZOS).save(art / f"cursorracing-icon-{n}.png")
icon.save(art / "cursorracing-icon.ico", sizes=[(16,16),(32,32),(48,48),(256,256)])
