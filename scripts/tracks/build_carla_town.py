"""Sample CARLA TownBig OpenDRIVE into elevated left/right road edges for the free-roam viewer."""
import json
import math
import sys
import xml.etree.ElementTree as ET
from pathlib import Path


def active(items, s, key):
    return next((item for item in reversed(items) if float(item.get(key)) <= s + 1e-8), None)


def cubic(item, s, key):
    if item is None:
        return 0
    d = s - float(item.get(key))
    a, b, c, e = (float(item.get(k)) for k in "abcd")
    return a + d * (b + d * (c + d * e))


def sample(road):
    geoms = road.findall("planView/geometry")
    elevations = road.findall("elevationProfile/elevation")
    sections = road.findall("lanes/laneSection")
    offsets = road.findall("lanes/laneOffset")
    length = float(road.get("length"))
    steps = max(1, math.ceil(length / 4))
    points = []
    for s in sorted({length*i/steps for i in range(steps+1)} | {float(x.get("s")) for x in geoms+sections}):
        g = active(geoms, s, "s")
        h, x, y = (float(g.get(k)) for k in ("hdg", "x", "y"))
        ds = s - float(g.get("s"))
        k = float(g[0].get("curvature", 0))
        if k:
            x += (math.sin(h+k*ds)-math.sin(h))/k
            y += (math.cos(h)-math.cos(h+k*ds))/k
            h += k*ds
        elif g[0].tag == "line":
            x += ds*math.cos(h)
            y += ds*math.sin(h)
        else:
            raise ValueError(g[0].tag)
        section = active(sections, s, "s")
        local = s-float(section.get("s"))
        offset = cubic(active(offsets, s, "s"), s, "s")
        row = []
        for side, sign in (("left", 1), ("right", -1)):
            width = sum(cubic(active(l.findall("width"), local, "sOffset"), local, "sOffset")
                        for l in section.findall(side+"/lane") if l.get("type") in ("driving","parking","shoulder"))
            edge = offset+sign*width
            row.extend((x-edge*math.sin(h), cubic(active(elevations,s,"s"),s,"s"), -y-edge*math.cos(h)))
        points.append([round(v, 2) for v in row])
    return points


if __name__ == "__main__":
    roads = [sample(r) for r in ET.parse(sys.argv[1]).findall("road")]
    Path(sys.argv[2]).write_text(json.dumps(roads,separators=(",",":")))
