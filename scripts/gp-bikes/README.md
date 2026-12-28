# GP Bikes asset preparation

Run from the repository root using Python 3.10 or newer.

```powershell
python scripts/gp-bikes/convert.py scan "D:\Downloads\MotoGP 2024 MOD v1.1c.zip"
python scripts/gp-bikes/convert.py inspect "E:\exports\bike.pkz"
python scripts/gp-bikes/convert.py unpack "E:\exports\bike.pkz" "E:\exports\unpacked"
python scripts/gp-bikes/convert.py paint "E:\exports\paint.pnt" "E:\exports\paint-images"
python scripts/gp-bikes/convert.py mesh "E:\exports\bike.obj" "E:\exports\bike.glb"
python scripts/gp-bikes/convert.py texture "E:\exports\livery.tga" "E:\exports\livery.png"
python scripts/gp-bikes/test_convert.py
```

The scanner reads the outer ZIP without extracting the full mod. Unpack accepts ZIP-compatible PKZ files and rejects unsafe paths and oversized entries. Paint extracts validated embedded legacy DDS images when present. It does not decrypt or decode proprietary PNT payloads. The supplied MotoGP pack contains 13 opaque PKZ files and 24 PNT files. The sampled PNT contained no directly embedded DDS, so its textures could not be extracted. No model or paint from that pack has been converted by this tool.

Mesh conversion uses the optional Python package `trimesh` for OBJ, PLY, STL and glTF. It copies validated GLB files directly. This path does not preserve character rigs or animation reliably. Texture conversion uses the optional package `Pillow`. For rigged riders, export a properly skinned GLB from the original authoring application. Keep original UVs and match the paint to that model. This tool does not automatically attach textures to a bike or publish assets.

## Source exports

Ask the author for the editable bike mesh and matching texture sheets, or an authorized GLB/FBX export. Convert FBX with a DCC application to GLB or OBJ as appropriate. PiBoSo's FBX2EDF tools export *to* EDF; that does not establish a reverse EDF exporter. PaintEd is used to pack paint sheets into PNT, and is not a verified general-purpose PNT-to-image exporter. Some PKZ files are ordinary ZIP containers, while others are opaque. Renaming an opaque PKZ does not decode it.

Research references

- [PiBoSo rider templates and conversion tools](https://forum.mx-bikes.com/index.php?topic=2024.0)
- [GP Bikes PaintEd workflow](https://gpb-mods.com/rider-template-v1-5/)
- [GP Bikes community report on encrypted PKZ](https://steamcommunity.com/app/848050/discussions/0/3825299737957463250/)

Only use assets cleared for modification and redistribution. The pipeline never uploads files or changes the original inputs.
