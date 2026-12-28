"""Convert the readable Jesko LOD B with neutral stand-in textures.

The main KN5 is encrypted. This script uses only the separately supplied,
readable LOD and does not access or decrypt the main model.
"""
import io
import os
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
    # The readable LOD omits textures. Reuse the supplied default skin maps
    # where they match the material slots; the remaining maps are placeholders.
    skin_dir = os.path.join(os.path.dirname(path), "skins", "1")
    skin_files = {f.lower(): os.path.join(skin_dir, f) for f in os.listdir(skin_dir)} if os.path.isdir(skin_dir) else {}
    for name in missing:
        if name.lower() in skin_files:
            with open(skin_files[name.lower()], "rb") as fh:
                textures[name] = fh.read()
            continue
        key = name.lower()
        if any(part in key for part in ("normal", "_nm", "_n.")):
            color = (128, 128, 255)
        elif "paint" in key or "metal_detail" in key:
            color = (255, 255, 255)
        else:
            color = (100, 100, 100)
        textures[name] = solid_png(color)
    return textures, materials, nodes


original_spec = port.auto_spec


def jesko_spec(material, stats, preset, by_name=None):
    spec, cls = original_spec(material, stats, preset, by_name)
    if material["name"] in ("paint", "paint2", "paint3"):
        # The AC paint is a highly tiled colour detail over a neutral diffuse.
        # Use the supplied detail map for the paint colour, including its skin overrides.
        spec.pop("palette", None)
        spec.pop("detail", None)
        spec["tex"] = material["maps"]["txDetail"]
        spec["color"] = (255, 255, 255)
        spec["scale"] = 1.0
        spec["mode"] = "OPAQUE"
        cls = "paint"
    return spec, cls


if __name__ == "__main__":
    port.read_kn5 = read_lod
    port.auto_spec = jesko_spec
    port.main()
