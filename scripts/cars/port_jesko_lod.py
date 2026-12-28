"""Convert the readable Jesko LOD B with neutral stand-in textures.

The main KN5 is encrypted. This script uses only the separately supplied,
readable LOD and does not access or decrypt the main model.
"""
import io
import sys
from pathlib import Path
from PIL import Image
sys.path.insert(0, str(Path(__file__).resolve().parent))
import port_ac_car as port

read_kn5 = port.read_kn5


def solid_png(rgb):
    buf = io.BytesIO()
    Image.new("RGB", (8, 8), rgb).save(buf, format="PNG")
    return buf.getvalue()


def read_lod(path):
    textures, materials, nodes = read_kn5(path)
    missing = {name for mat in materials for name in mat["maps"].values()
               if name and name not in textures}
    for name in missing:
        key = name.lower()
        if any(part in key for part in ("normal", "_nm", "_n.")):
            color = (128, 128, 255)
        elif "paint" in key:
            color = (35, 80, 105)
        else:
            color = (100, 100, 100)
        textures[name] = solid_png(color)
    return textures, materials, nodes


if __name__ == "__main__":
    port.read_kn5 = read_lod
    port.main()
