"""Edit a 1080p CursorRacing trailer from capture-cursorracing-trailer-v2.mjs.

Requires Pillow, NumPy and ffmpeg. All music and graphics are generated here.
Usage: python scripts/site/build-cursorracing-trailer-v2.py [capture-dir] [output]
"""
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import wave

import numpy as np
from PIL import Image, ImageDraw, ImageFont

ROOT = Path(__file__).resolve().parents[2]
CAPTURE = Path(sys.argv[1]) if len(sys.argv) > 1 else Path("D:/CursorRacing-trailer/capture")
OUTPUT = Path(sys.argv[2]) if len(sys.argv) > 2 else ROOT / "public/media/cursorracing-trailer.mp4"
W, H, FPS = 1920, 1080, 30
RED = (239, 29, 44)
SHOTS = [
    ("interlagos_f1_2023-tv_side", "01 / THE GRID", "Interlagos", 1.1),
    ("interlagos_f1_2023-chase_low", "02 / OPEN WHEEL", "Chase the apex", 1.8),
    ("silverstone_2024-tv_pod", "03 / COCKPIT", "Inside the RB22", 1.0),
    ("silverstone_2024-chase", "04 / RACING", "Silverstone", 2.0),
    ("spa_fenryr_2025-helicopter", "05 / CIRCUIT RACING", "Spa-Francorchamps", 1.2),
    ("spa_fenryr_2025-cockpit", "06 / WET WEATHER", "Drive in the rain", 1.5),
    ("abu_dhabi_2024-tv_side", "07 / NIGHT RACING", "Yas Marina", 1.0),
    ("abu_dhabi_2024-chase_low", "08 / THE FINAL LAP", "Race under lights", 2.0),
]


def font(size, bold=False, italic=False):
    name = "arialbi.ttf" if bold and italic else "arialbd.ttf" if bold else "arial.ttf"
    return ImageFont.truetype(str(Path(os.environ.get("WINDIR", "C:/Windows")) / "Fonts" / name), size)


def ffmpeg(*args):
    subprocess.run(["ffmpeg", "-hide_banner", "-loglevel", "error", "-y", *map(str, args)], check=True)


def title_image(path, label, title):
    im = Image.new("RGBA", (W, H))
    d = ImageDraw.Draw(im)
    d.polygon([(75, 877), (730, 877), (691, 1017), (75, 1017)], fill=(8, 12, 19, 232))
    d.polygon([(75, 877), (87, 877), (87, 1017), (75, 1017)], fill=RED + (255,))
    d.text((111, 893), label, font=font(23, True), fill=(255, 85, 94, 255))
    d.text((108, 930), title, font=font(48, True, True), fill=(250, 250, 252, 255))
    d.line((111, 1003, 380, 1003), fill=(112, 123, 141, 210), width=2)
    im.save(path)


def card(path, end=False):
    im = Image.new("RGB", (W, H), (9, 12, 18))
    d = ImageDraw.Draw(im)
    for x in range(-500, W + 500, 90):
        d.line((x, H, x + 360, 0), fill=(18, 23, 32), width=2)
    for y in range(0, H, 90):
        d.line((0, y, W, y), fill=(17, 22, 30), width=1)
    d.polygon([(0, 0), (22, 0), (22, H), (0, H)], fill=RED)
    logo = Image.open(ROOT / "public/press/launcher/cursorracing-logo-1280.png").convert("RGBA")
    bbox = logo.getbbox()
    if bbox:
        logo = logo.crop(bbox)
    logo.thumbnail((1080, 230), Image.Resampling.LANCZOS)
    im.paste(logo, (150, 310), logo)
    d = ImageDraw.Draw(im)
    d.rectangle((154, 565, 735, 570), fill=RED)
    d.text((150, 605), "F1-INSPIRED SIM RACING", font=font(34, True, True), fill=(205, 211, 223))
    if end:
        d.text((150, 810), "PLAY IN YOUR BROWSER", font=font(26, True), fill=(255, 84, 94))
        d.text((148, 855), "cursorracing.vercel.app", font=font(49, True), fill=(247, 249, 252))
    else:
        d.text((150, 825), "THE GAMEPLAY TRAILER", font=font(27, True), fill=(150, 163, 184))
    im.save(path)


def score(path):
    """An original 120 BPM electronic score with synthesized pass-by accents."""
    sr, seconds = 44100, 40
    n = sr * seconds
    mix = np.zeros((n, 2), dtype=np.float32)
    rng = np.random.default_rng(2247)

    def add(start, duration, sound, pan=0):
        first = max(0, round(start * sr))
        count = min(round(duration * sr), n - first)
        if count <= 0:
            return
        t = np.arange(count, dtype=np.float64) / sr
        signal = sound(t).astype(np.float32)
        mix[first:first + count, 0] += signal * (1 - max(0, pan))
        mix[first:first + count, 1] += signal * (1 + min(0, pan))

    def kick(t):
        phase = 2 * np.pi * (48 * t + 85 * (1 - np.exp(-32 * t)) / 32)
        return .45 * np.sin(phase) * np.exp(-8 * t) * np.minimum(1, t * 900)

    def hat(t):
        noise = rng.standard_normal(len(t))
        high = np.diff(noise, prepend=0)
        return .036 * high * np.exp(-38 * t) * np.minimum(1, t * 1200)

    def bass(t, hz):
        env = np.minimum(1, t * 110) * np.exp(-2.7 * t)
        p = 2 * np.pi * hz * t
        return .19 * (np.sin(p) + .27 * np.sin(2 * p) + .10 * np.sin(3 * p)) * env

    def pluck(t, hz):
        p = 2 * np.pi * hz * t
        return .075 * (np.sin(p) + .3 * np.sin(2 * p) + .14 * np.sin(3 * p)) * np.minimum(1, t * 100) * np.exp(-7 * t)

    notes = [46.25, 46.25, 55.0, 41.2, 46.25, 61.74, 55.0, 41.2]
    melody = [185, 220, 246.94, 277.18, 220, 164.81, 185, 246.94]
    for beat in range(80):
        t = beat * .5
        if 2 <= beat < 76:
            add(t, .35, kick)
            add(t + .25, .12, hat, .35 if beat % 2 else -.35)
            add(t, .12, hat, -.15 if beat % 2 else .15)
        if 4 <= beat < 76:
            add(t + .02, .44, lambda x, hz=notes[(beat // 2) % 8]: bass(x, hz))
        if 8 <= beat < 76:
            for sub in (0, .25):
                hz = melody[(beat * 2 + int(sub * 4)) % 8]
                add(t + sub, .24, lambda x, hz=hz: pluck(x, hz), .3 if sub else -.3)
    for cut in range(4, 37, 4):
        def sweep(t):
            env = np.sin(np.pi * np.minimum(1, t / .7)) ** 2
            noise = np.diff(rng.standard_normal(len(t)), prepend=0)
            return .026 * noise * env
        add(cut - .32, .7, sweep, .15)
    for cut in (4, 12, 20, 28):
        def engine(t):
            env = np.sin(np.pi * np.minimum(1, t / 1.5)) ** 2
            phase = 2 * np.pi * (72 * t + 95 * t * t)
            return .035 * env * (np.sin(phase) + .35 * np.sin(2 * phase) + .15 * np.sin(4 * phase))
        add(cut + .2, 1.5, engine, -.2)
    fade = np.minimum(1, np.arange(n) / (sr * .18)) * np.minimum(1, (n - 1 - np.arange(n)) / (sr * 1.2))
    mix *= fade[:, None]
    mix *= .88 / max(1, float(np.max(np.abs(mix))))
    with wave.open(str(path), "wb") as f:
        f.setnchannels(2)
        f.setsampwidth(2)
        f.setframerate(sr)
        f.writeframes((np.clip(mix, -1, 1) * 32767).astype("<i2").tobytes())


def quoted(path):
    return "'" + path.resolve().as_posix().replace("'", "'\\''") + "'"


def encode_args():
    return ["-c:v", "libx264", "-threads", "6", "-preset", "medium", "-crf", "23", "-pix_fmt", "yuv420p"]


def main():
    OUTPUT.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix="edit-", dir=CAPTURE.parent) as temp:
        temp = Path(temp)
        clips = []
        for end in (False,):
            art = temp / "intro.png"
            card(art, end)
            clip = temp / "intro.mp4"
            ffmpeg("-loop", "1", "-i", art, "-vf",
                   "scale=2100:1182,zoompan=z='1.01+0.00012*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1920x1080:fps=30,format=yuv420p",
                   "-t", "4", *encode_args(), clip)
            clips.append(clip)
        for index, (folder, label, title, offset) in enumerate(SHOTS):
            print("Editing", folder, flush=True)
            source = CAPTURE / folder
            frames = json.loads((source / "frames.json").read_text())
            if len(frames) < 10:
                raise ValueError(f"Insufficient frames for {folder}")
            start = frames[0]["time"] + offset
            chosen = [f for f in frames if start <= f["time"] <= start + 4.1]
            if len(chosen) < 10:
                raise ValueError(f"Insufficient duration for {folder}")
            listing = temp / f"frames-{index}.txt"
            lines = []
            for a, b in zip(chosen, chosen[1:]):
                lines.extend([f"file {quoted(source / a['name'])}", f"duration {max(.001, b['time'] - a['time']):.6f}"])
            lines.append(f"file {quoted(source / chosen[-1]['name'])}")
            listing.write_text("\n".join(lines), encoding="utf-8")
            art = temp / f"title-{index}.png"
            title_image(art, label, title)
            clip = temp / f"shot-{index}.mp4"
            ffmpeg("-f", "concat", "-safe", "0", "-i", listing, "-loop", "1", "-i", art,
                   "-filter_complex_threads", "2", "-filter_complex",
                   "[0:v]fps=30,scale=1920:1080,setsar=1[base];[1:v]format=rgba,fade=t=in:st=0.15:d=0.25:alpha=1,fade=t=out:st=2.7:d=0.3:alpha=1[title];[base][title]overlay=0:0:shortest=1,format=yuv420p[v]",
                   "-map", "[v]", "-t", "4", *encode_args(), clip)
            clips.append(clip)
        art = temp / "outro.png"
        card(art, True)
        clip = temp / "outro.mp4"
        ffmpeg("-loop", "1", "-i", art, "-vf",
               "scale=2100:1182,zoompan=z='1.025-0.00012*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1920x1080:fps=30,format=yuv420p,fade=t=in:d=0.25,fade=t=out:st=3.7:d=0.3",
               "-t", "4", *encode_args(), clip)
        clips.append(clip)
        listing = temp / "clips.txt"
        listing.write_text("\n".join(f"file {quoted(p)}" for p in clips), encoding="utf-8")
        audio = temp / "score.wav"
        score(audio)
        ffmpeg("-f", "concat", "-safe", "0", "-i", listing, "-i", audio,
               "-map", "0:v", "-map", "1:a", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
               "-t", "40", "-movflags", "+faststart", OUTPUT)
    print(OUTPUT)


if __name__ == "__main__":
    main()
