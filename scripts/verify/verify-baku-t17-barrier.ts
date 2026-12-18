import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import * as THREE from 'three';

import { trackColliders } from '../../src/lib/sim/track-colliders';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { loadTrackGeometry } from '../lib/glb-geometry';

const id = 'baku_f1_2022';
const raw = JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson;
setActiveTrack(id, raw);

const track = getActiveTrackData(1200);
const root = loadTrackGeometry(track);
const wallMesh = root.getObjectByName('Track_Collider_Wall_Left');
assert.ok(wallMesh instanceof THREE.Mesh, 'Baku T17 left wall collider must exist');
const geometry = wallMesh.geometry;
const indexBefore = geometry.getIndex();
assert.ok(indexBefore, 'Baku T17 wall collider must be indexed');

const walls = trackColliders(root).walls;
const indexAfter = geometry.getIndex();
assert.ok(indexAfter && indexAfter.count < indexBefore.count, 'T17 intrusion triangles must be removed from the visible collider mesh');

const probeX = -397.68356;
const probeZ = 267.85638;
const candidates = new Int32Array(64);
const count = walls.near(probeX, probeZ, 3, candidates);
let nearest = Infinity;
for (let i = 0; i < count; i++) {
  const offset = candidates[i] * 6;
  const ax = walls.segments[offset];
  const az = walls.segments[offset + 1];
  const bx = walls.segments[offset + 2];
  const bz = walls.segments[offset + 3];
  const dx = bx - ax;
  const dz = bz - az;
  const lengthSq = dx * dx + dz * dz;
  const t = lengthSq > 0
    ? Math.max(0, Math.min(1, ((probeX - ax) * dx + (probeZ - az) * dz) / lengthSq))
    : 0;
  nearest = Math.min(nearest, Math.hypot(probeX - (ax + dx * t), probeZ - (az + dz * t)));
}
assert.ok(nearest > 2, `A wall collider still intrudes into T17 (${nearest.toFixed(2)} m from the road point)`);

console.log(`Baku T17 barrier verified: ${indexBefore.count - indexAfter.count} mesh indices removed; no wall within 2 m of the intrusion point.`);
