"""Trace Silverstone's pit lane from its own asphalt mesh, then store the entry, exit and centreline."""
import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path

import numpy as np
from scipy import ndimage, spatial
from skimage.graph import MCP_Geometric
from skimage.morphology import skeletonize

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "scripts" / "tracks"))
import centreline as cl  # noqa: E402
import glbio  # noqa: E402
import surface as srf  # noqa: E402

TRACK = ROOT / "public" / "tracks" / "silverstone_2024"
MODEL = TRACK / "silverstone_2024.glb"
DATA = TRACK / "track_data.json"
PIT_MATERIAL = "asph_pitlane.001"
DECODE_SCRIPT = ROOT / "scripts" / "tracks" / "decode-track-glb.mjs"


def circular_distance(a, b, length):
    d = abs(a - b) % length
    return min(d, length - d)


def main():
    data = json.loads(DATA.read_text(encoding="utf-8"))
    length = float(data["metadata"]["lengthMeters"])
    samples = data["samples"]
    spacing = length / len(samples)
    positions = np.asarray([sample["p"] for sample in samples], dtype=np.float64)
    old_entry = float(data["pitLane"]["entryS"])
    old_exit = float(data["pitLane"]["exitS"])

    with tempfile.NamedTemporaryFile(prefix="silverstone-pit-", suffix=".glb", delete=False) as f:
        decoded_path = Path(f.name)
    try:
        subprocess.run(["node", str(DECODE_SCRIPT), str(MODEL), str(decoded_path)], cwd=ROOT, check=True)
        document, binary = glbio.load(decoded_path)
    finally:
        decoded_path.unlink(missing_ok=True)

    material_names = {i: material.get("name", "") for i, material in enumerate(document.get("materials", []))}
    triangles = []
    for primitive in glbio.prims(document, binary):
        if primitive.mat < 0 or material_names[primitive.mat] != PIT_MATERIAL:
            continue
        mesh_triangles = primitive.v[primitive.f]
        normal = np.cross(mesh_triangles[:, 1] - mesh_triangles[:, 0], mesh_triangles[:, 2] - mesh_triangles[:, 0])
        normal_length = np.linalg.norm(normal, axis=1)
        triangles.append(mesh_triangles[np.abs(normal[:, 1]) > 0.7 * normal_length])
    if not triangles:
        raise SystemExit(f"No horizontal triangles found for pit-lane material {PIT_MATERIAL}")
    pit_triangles = np.concatenate(triangles)

    raster, _, road = cl.build_masks(
        pit_triangles,
        np.zeros(len(pit_triangles), np.int32),
        [0],
        [],
        res=0.5,
        margin=20.0,
    )
    skeleton = skeletonize(road > 0)
    components, _ = ndimage.label(skeleton, structure=np.ones((3, 3), np.uint8))
    neighbour_count = ndimage.convolve(skeleton.astype(np.uint8), np.ones((3, 3), np.uint8), mode="constant")
    endpoint_pixels = np.argwhere(skeleton & (neighbour_count == 2))
    if len(endpoint_pixels) < 2:
        raise SystemExit("The pit-lane mesh has fewer than two open centreline endpoints")

    sample_tree = spatial.cKDTree(positions[:, [0, 2]])
    endpoint_records = []
    for pixel in endpoint_pixels:
        component = int(components[tuple(pixel)])
        xz = np.asarray([
            raster.lo[0] + pixel[1] * raster.res,
            raster.lo[1] + pixel[0] * raster.res,
        ])
        distance, index = sample_tree.query(xz)
        s = float(index * spacing)
        if distance <= 25.0:
            endpoint_records.append((component, tuple(map(int, pixel)), s, float(distance)))

    pairs = []
    for i, a in enumerate(endpoint_records):
        for b in endpoint_records[i + 1:]:
            if a[0] != b[0]:
                continue
            a_entry = circular_distance(a[2], old_entry, length) + circular_distance(b[2], old_exit, length)
            b_entry = circular_distance(b[2], old_entry, length) + circular_distance(a[2], old_exit, length)
            entry, exit = (a, b) if a_entry <= b_entry else (b, a)
            marker_error = min(a_entry, b_entry)
            separation = (exit[2] - entry[2]) % length
            # The authored markers identify which side is pit entry and exit; prefer the physical path spanning them.
            if 180.0 <= separation <= 900.0:
                pairs.append((marker_error + entry[3] + exit[3], entry, exit))
    if not pairs:
        raise SystemExit("Could not match pit-lane mesh endpoints to the circuit's entry and exit")
    _, entry, exit = min(pairs, key=lambda item: item[0])

    cost = np.where((skeleton) & (components == entry[0]), 1.0, np.inf)
    route = MCP_Geometric(cost, fully_connected=True)
    route.find_costs([entry[1]])
    pixels = np.asarray(route.traceback(exit[1]), dtype=np.int64)
    if len(pixels) < 20:
        raise SystemExit(f"Pit-lane centreline is unexpectedly short ({len(pixels)} raster cells)")

    path_xz = np.column_stack([
        raster.lo[0] + pixels[:, 1] * raster.res,
        raster.lo[1] + pixels[:, 0] * raster.res,
    ])
    path_xz = np.stack([
        ndimage.gaussian_filter1d(path_xz[:, 0], 2.0, mode="nearest"),
        ndimage.gaussian_filter1d(path_xz[:, 1], 2.0, mode="nearest"),
    ], axis=1)
    path_xz[0] = [raster.lo[0] + entry[1][1] * raster.res, raster.lo[1] + entry[1][0] * raster.res]
    path_xz[-1] = [raster.lo[0] + exit[1][1] * raster.res, raster.lo[1] + exit[1][0] * raster.res]
    segment_lengths = np.linalg.norm(np.diff(path_xz, axis=0), axis=1)
    path_s = np.concatenate([[0.0], np.cumsum(segment_lengths)])
    lane_length = float(path_s[-1])
    distances = np.arange(0.0, lane_length, 5.0)
    xz = np.column_stack([
        np.interp(distances, path_s, path_xz[:, 0]),
        np.interp(distances, path_s, path_xz[:, 1]),
    ])

    soup = srf.TriSoup(pit_triangles, np.zeros(len(pit_triangles), np.int32), np.zeros((len(pit_triangles), 3), np.float32))
    y_fallback = float(np.median(pit_triangles[:, :, 1]))
    points = []
    for x, z in xz:
        height = soup.height_near(float(x), float(z), y_fallback, window=3.0)
        y = height[0] if height is not None else y_fallback
        points.append([float(x), float(y), float(z)])

    data["pitLane"].update({
        "entryS": round(entry[2], 1),
        "exitS": round(exit[2], 1),
        "widthM": 12,
        "centerline": [[round(v, 3) for v in p] for p in points],
    })
    DATA.write_text(json.dumps(data, separators=(",", ":")), encoding="utf-8")
    print(
        f"Silverstone pit lane from {PIT_MATERIAL}: entry {entry[2]:.1f} m, exit {exit[2]:.1f} m, "
        f"{lane_length:.1f} m centreline ({len(points)} points)."
    )


if __name__ == "__main__":
    main()
