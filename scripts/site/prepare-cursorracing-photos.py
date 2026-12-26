"""Prepare the CursorRacing press photos from recorded gameplay and supplied screenshots."""
from pathlib import Path
import sys
from PIL import Image, ImageOps

root = Path(__file__).resolve().parents[2]
capture = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("E:/CursorRacing/task-temp/capture-clean")
screens = Path(sys.argv[2]) if len(sys.argv) > 2 else Path.home() / "Pictures/Screenshots"
photos = {
    "interlagos-grid.jpg": capture / "interlagos_f1_2023/still-1.jpg",
    "yas-marina-grid.jpg": capture / "abu_dhabi_2024/still-1.jpg",
    "spa-trackside.jpg": capture / "spa_fenryr_2025/still-0.jpg",
    "sunset-circuit.jpg": screens / "Screenshot (42).png",
    "wet-circuit.jpg": screens / "Screenshot 2026-12-20 014417.png",
    "night-cockpit.jpg": screens / "Screenshot 2026-12-26 000206.png",
}
for dest in [root / "docs/media", root / "public/press/screenshots"]:
    dest.mkdir(parents=True, exist_ok=True)
    for name, source in photos.items():
        with Image.open(source) as im:
            im = ImageOps.exif_transpose(im).convert("RGB")
            im.save(dest / name, quality=93, optimize=True, subsampling=0)
with Image.open(photos["interlagos-grid.jpg"]) as im:
    im.convert("RGB").save(root / "public/press/trailer-poster.jpg", quality=93, optimize=True)
print("Prepared", len(photos), "CursorRacing photos")
