import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";
import { addTownRoadSnow, createSnowfall, createWinterSnow, WINTER_EVENT_TRACKS } from "../src/lib/render/winter-snow.ts";

test("winter snow is a visual event gated to selected tracks and High or Ultra", () => {
  const point = (index, x) => ({
    index, s: index * 10, t: index / 2,
    position: new THREE.Vector3(x, 0, 0),
    tangent: new THREE.Vector3(0, 0, 1),
    normal: new THREE.Vector3(0, 1, 0),
    binormal: new THREE.Vector3(1, 0, 0),
    width: 12, bankingRad: 0, curvature: 0, verticalCurvature: 0, slopeSin: 0,
    sector: 1, turnNumber: index, turnName: "", runoffStyle: "none",
    kerbLeft: false, kerbRight: false, drsZone: false, racingLineOffset: 0,
    optimalSpeedKmh: 100, brakingZone: 0,
  });
  const track = { id: "spa_fenryr_2025", samples: [point(0, 0), point(1, 10), point(2, 20)] };
  assert.ok(WINTER_EVENT_TRACKS.has(track.id));
  assert.equal(createWinterSnow(track, "medium"), null);
  assert.equal(createWinterSnow({ ...track, id: "monaco" }, "ultra"), null);
  const effect = createWinterSnow(track, "high");
  assert.ok(effect);
  assert.equal(effect.group.children.length, 3);
  const camera = new THREE.PerspectiveCamera();
  camera.position.set(5, 10, -2);
  effect.update(camera);
  assert.equal(effect.group.position.x, 0);
  effect.dispose();
});

test("TownBig snow banks are render-only and omitted below High", () => {
  const road = [
    [0, 0, 0, 8, 0, 0],
    [0, 0, 20, 8, 0, 20],
  ];
  const scene = new THREE.Scene();
  assert.equal(addTownRoadSnow(scene, [road], "medium"), null);
  const banks = addTownRoadSnow(scene, [road], "high");
  assert.ok(banks);
  assert.equal(scene.children.includes(banks), true);
  assert.equal(banks.children.length, 2);
  const snowfall = createSnowfall("low");
  assert.equal(snowfall, null);
  banks.traverse((object) => {
    if (object instanceof THREE.Mesh) assert.equal(object.userData.physics, undefined);
  });
});
