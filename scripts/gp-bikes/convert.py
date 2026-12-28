"""Inspect GP Bikes packages and prepare legally exported assets for CursorRacing."""
import argparse
import hashlib
import io
import json
import shutil
import struct
import sys
import zipfile
from pathlib import Path, PurePosixPath

MAX_ENTRY = 512 * 1024 * 1024
MAX_TOTAL = 4 * 1024 * 1024 * 1024

def safe_path(root, name):
    p = PurePosixPath(name.replace("\\", "/"))
    if p.is_absolute() or not p.parts or any(x in ("..", ".") or ":" in x for x in p.parts):
        raise ValueError(f"Unsafe archive path: {name}")
    result = root.joinpath(*p.parts).resolve()
    if not result.is_relative_to(root.resolve()):
        raise ValueError(f"Unsafe archive path: {name}")
    return result

def pnt_info(data):
    if not data.startswith(b"PNT\0"):
        raise ValueError("Not a PNT container")
    end = data.find(b"\0", 4, 260)
    if end < 0:
        raise ValueError("Invalid PNT name")
    return {"name": data[4:end].decode("cp1252", errors="replace"),
            "bytes": len(data), "embedded_dds": data.count(b"DDS ")}

def dds_size(data, start):
    if start + 128 > len(data) or data[start:start+4] != b"DDS ":
        return 0
    size, flags, height, width, pitch, depth, mips = struct.unpack_from("<7I", data, start+4)
    if size != 124 or not 0 < width <= 16384 or not 0 < height <= 16384:
        return 0
    pfsize, pflags, fourcc, bits = struct.unpack_from("<4I", data, start+76)
    if pfsize != 32 or data[start+112:start+116] != b"\0\0\0\0":
        return 0
    code = fourcc.to_bytes(4, "little")
    block = 8 if code == b"DXT1" else 16 if code in (b"DXT3", b"DXT5") else 0
    if not block and (fourcc or bits not in (24, 32)):
        return 0
    total = 128
    for level in range(max(1, min(mips, 15))):
        w, h = max(1, width >> level), max(1, height >> level)
        total += ((w+3)//4)*((h+3)//4)*block if block else ((w*bits+7)//8)*h
    return total if start+total <= len(data) else 0

def extract_pnt(path, out):
    data = path.read_bytes()
    info = pnt_info(data)
    pos = count = 0
    while True:
        pos = data.find(b"DDS ", pos)
        if pos < 0:
            break
        size = dds_size(data, pos)
        if size:
            out.mkdir(parents=True, exist_ok=True)
            dest = out / f"texture-{count:02}.dds"
            with dest.open("xb") as f:
                f.write(data[pos:pos+size])
            count += 1
            pos += size
        else:
            pos += 4
    return {**info, "extracted_dds": count,
            "note": "No supported embedded DDS found; export source textures with an authorized tool." if not count else "Extracted validated embedded DDS images."}

def unpack(path, out):
    if not zipfile.is_zipfile(path):
        raise ValueError("PKZ is not ZIP-compatible. This container needs its author's export or a compatible decoder.")
    with zipfile.ZipFile(path) as z:
        entries = z.infolist()
        if sum(i.file_size for i in entries) > MAX_TOTAL or any(i.file_size > MAX_ENTRY for i in entries):
            raise ValueError("Archive exceeds extraction limits")
        # Validate every path before writing any entry.
        targets = [safe_path(out, i.filename) for i in entries]
        for i, dest in zip(entries, targets):
            if i.is_dir():
                continue
            dest.parent.mkdir(parents=True, exist_ok=True)
            with z.open(i) as src, dest.open("xb") as dst:
                shutil.copyfileobj(src, dst)
    return {"files": sum(not i.is_dir() for i in entries)}

def scan_bundle(path):
    """Inspect nested assets without unpacking a multi-gigabyte mod bundle."""
    records = []
    with zipfile.ZipFile(path) as archive:
        for item in archive.infolist():
            if item.is_dir():
                continue
            suffix = Path(item.filename).suffix.lower()
            if suffix not in (".pkz", ".pnt", ".edf"):
                continue
            with archive.open(item) as stream:
                head = stream.read(260)
            record = {"path": item.filename, "bytes": item.file_size, "type": suffix[1:]}
            if head.startswith(b"PNT\0"):
                end = head.find(b"\0", 4)
                record["paint_name"] = head[4:end].decode("cp1252", errors="replace") if end >= 4 else None
                record["status"] = "PNT container; texture decoding not guaranteed"
            elif suffix == ".pkz":
                record["status"] = "ZIP candidate" if head.startswith(b"PK\x03\x04") else "Opaque PKZ; source mesh export required"
            records.append(record)
    return {"source": str(path), "assets": records}

def convert_mesh(src, dest):
    if dest.exists():
        raise ValueError("Output already exists")
    if src.suffix.lower() == ".glb":
        data = src.read_bytes()
        if len(data) < 12 or data[:4] != b"glTF" or struct.unpack_from("<II", data, 4) != (2, len(data)):
            raise ValueError("Invalid GLB 2.0 header")
        dest.parent.mkdir(parents=True, exist_ok=True)
        dest.write_bytes(data)
    elif src.suffix.lower() in (".obj", ".ply", ".stl", ".gltf"):
        try:
            import trimesh
        except ImportError as exc:
            raise ValueError("Mesh conversion requires trimesh in your Python environment") from exc
        scene = trimesh.load(str(src), force="scene", process=False)
        if not scene.geometry:
            raise ValueError("No mesh geometry found")
        data = scene.export(file_type="glb")
        dest.parent.mkdir(parents=True, exist_ok=True)
        with dest.open("xb") as f:
            f.write(data)
    else:
        raise ValueError("Unsupported mesh. EDF requires an authorized source export in a supported mesh format.")
    return {"output": str(dest), "sha256": hashlib.sha256(dest.read_bytes()).hexdigest()}

def convert_texture(src, dest):
    if dest.exists():
        raise ValueError("Output already exists")
    try:
        from PIL import Image
    except ImportError as exc:
        raise ValueError("Texture conversion requires Pillow in your Python environment") from exc
    dest.parent.mkdir(parents=True, exist_ok=True)
    with Image.open(src) as im, dest.open("xb") as f:
        im.save(f, format="PNG")
    return {"output": str(dest)}

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    for name in ("inspect", "scan", "unpack", "paint", "mesh", "texture"):
        p = sub.add_parser(name)
        p.add_argument("source", type=Path)
        if name not in ("inspect", "scan"):
            p.add_argument("output", type=Path)
    args = parser.parse_args()
    try:
        src = args.source
        if args.command == "scan":
            result = scan_bundle(src)
        elif args.command == "inspect":
            if zipfile.is_zipfile(src):
                with zipfile.ZipFile(src) as z:
                    result = {"format": "zip", "entries": [{"name": i.filename, "bytes": i.file_size} for i in z.infolist()]}
            elif src.suffix.lower() == ".pnt":
                result = pnt_info(src.read_bytes())
            else:
                with src.open("rb") as f:
                    result = {"format": "unknown", "bytes": src.stat().st_size, "header": f.read(16).hex()}
        elif args.command == "unpack":
            result = unpack(src, args.output)
        elif args.command == "paint":
            result = extract_pnt(src, args.output)
            if not result["extracted_dds"]:
                print(json.dumps(result, indent=2))
                return 2
        elif args.command == "mesh":
            result = convert_mesh(src, args.output)
        else:
            result = convert_texture(src, args.output)
        print(json.dumps(result, indent=2))
        return 0
    except (ValueError, OSError, zipfile.BadZipFile, ImportError) as exc:
        print(f"Conversion failed: {exc}", file=sys.stderr)
        return 1

if __name__ == "__main__":
    sys.exit(main())
