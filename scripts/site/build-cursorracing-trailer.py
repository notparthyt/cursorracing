"""Build a silent CursorRacing trailer from capture-cursorracing.mjs recordings.

Requires Pillow and ffmpeg on PATH. Pass the capture directory as the first argument.
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
from PIL import Image, ImageDraw, ImageFont

root = Path(__file__).resolve().parents[2]
capture = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("E:/CursorRacing/task-temp/capture-clean")
output = root / "public/media/cursorracing-trailer.mp4"
output.parent.mkdir(parents=True, exist_ok=True)
size = (1280, 720)

def font(size, bold=False):
    names = ["arialbd.ttf" if bold else "arial.ttf", "DejaVuSans-Bold.ttf" if bold else "DejaVuSans.ttf"]
    for name in names:
        for directory in [Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts", Path("/usr/share/fonts/truetype/dejavu")]:
            try:
                return ImageFont.truetype(str(directory / name), size)
            except OSError:
                pass
    return ImageFont.load_default(size=size)

def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)], check=True)

def overlay(path, title, index):
    im = Image.new("RGBA", size)
    d = ImageDraw.Draw(im)
    d.rounded_rectangle((42, 580, 490, 674), radius=10, fill=(9, 11, 16, 215))
    d.rectangle((42, 590, 47, 664), fill=(237, 28, 36, 255))
    d.text((66, 593), f"CURSORRACING  /  {index:02d}", font=font(15, True), fill=(238, 79, 85, 255))
    d.text((65, 617), title, font=font(29, True), fill=(250, 250, 252, 255))
    im.save(path)

def card(path):
    im = Image.new("RGB", size, (9, 11, 16))
    d = ImageDraw.Draw(im)
    d.rectangle((0, 0, 12, 720), fill=(237, 28, 36))
    d.rectangle((100, 290, 1180, 293), fill=(237, 28, 36))
    d.text((100, 190), "CursorRacing", font=font(88, True), fill=(248, 248, 250))
    d.text((104, 326), "F1-INSPIRED SIM RACING", font=font(25, True), fill=(177, 186, 202))
    d.text((104, 570), "cursorracing.vercel.app", font=font(28, True), fill=(248, 248, 250))
    im.save(path)

def quote(path):
    return "'" + path.resolve().as_posix().replace("'", "'\\''") + "'"

with tempfile.TemporaryDirectory(prefix="cursorracing-trailer-") as tmp:
    tmp = Path(tmp)
    clips = []
    for index, (track, title, duration) in enumerate([
        ("interlagos_f1_2023", "Interlagos", 7),
        ("spa_fenryr_2025", "Spa-Francorchamps", 5),
        ("abu_dhabi_2024", "Yas Marina", 7),
    ], 1):
        folder = capture / track
        frames = json.loads((folder / "frames.json").read_text())
        if len(frames) < 2:
            raise ValueError(f"Not enough frames in {folder}")
        lines = []
        for a, b in zip(frames, frames[1:]):
            lines += [f"file {quote(folder / a['name'])}", f"duration {min(0.5, max(0.01, b['time'] - a['time'])):.6f}"]
        lines.append(f"file {quote(folder / frames[-1]['name'])}")
        listing = tmp / f"{index}.txt"
        listing.write_text("\n".join(lines), encoding="utf-8")
        graphic = tmp / f"{index}.png"
        overlay(graphic, title, index)
        clip = tmp / f"{index}.mp4"
        ffmpeg("-f", "concat", "-safe", "0", "-i", listing, "-loop", "1", "-i", graphic,
               "-filter_complex_threads", "2", "-filter_complex",
               f"[0:v]fps=24,scale=1280:720[base];[base][1:v]overlay,fade=t=in:d=0.3,fade=t=out:st={duration-0.3}:d=0.3,format=yuv420p[v]",
               "-map", "[v]", "-t", duration, "-c:v", "libx264", "-threads", "4", "-preset", "fast", "-crf", "22", clip)
        clips.append(clip)
    end = tmp / "end.png"
    card(end)
    clip = tmp / "end.mp4"
    ffmpeg("-loop", "1", "-i", end, "-vf", "fps=24,format=yuv420p,fade=t=in:d=0.4",
           "-t", "3", "-c:v", "libx264", "-threads", "4", "-preset", "fast", "-crf", "22", clip)
    clips.append(clip)
    listing = tmp / "clips.txt"
    listing.write_text("\n".join(f"file {quote(p)}" for p in clips), encoding="utf-8")
    ffmpeg("-f", "concat", "-safe", "0", "-i", listing, "-c", "copy", "-movflags", "+faststart", output)
print(output)
