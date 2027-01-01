import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { parseStreets, type StreetsJson } from "../src/lib/streets";
import { StreetShapes } from "../src/lib/street-map";

const raw = JSON.parse(readFileSync("public/tracks/carla_town13_slice/track_data.json", "utf8")) as { streets: StreetsJson };

test("Town13 minimap source includes the full street network instead of its lap loop", () => {
  const net = parseStreets(raw.streets);
  const shapes = new StreetShapes(net);
  assert.equal(net.streets.length, 216);
  assert.equal(net.junctions.length, 111);
  assert.equal(shapes.streets.length, net.streets.length);
  assert.ok(shapes.junctions.length > 0);
  assert.ok(shapes.streets.reduce((points, shape) => points + shape.points.length / 2, 0) > 1000);
});
