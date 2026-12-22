/**
 * Nurburgring GP: the two right-wall runs inside the road must not hit a car on the F1 line.
 * Run: npx tsx scripts/verify/verify-nurburgring-gp-wall-clearance.ts
 */
import assert from 'node:assert/strict';
import { DoubleSide, Mesh, Raycaster, Vector3 } from 'three';
import { readFileSync } from 'node:fs';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { aiLineOffsetM } from '../../src/lib/sim/speed-profile';
import { aiTrackFor } from '../../src/lib/sim/ai/ai-track';
import { trackColliders } from '../../src/lib/sim/track-colliders';
import { createGroundHit } from '../../src/lib/sim/f12026-car/TrackColliderQuery';
import { loadTrackGeometry } from '../lib/glb-geometry';
import { physicsLap } from '../ai/lib/physics-lap';

const id = 'nurburgring_gp_2016';
const data = JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8'));
const start = data.samples[0];
assert.ok(Math.abs(start.p[0] - 53) < 3 && Math.abs(start.p[2] + 481) < 5 && start.t[2] > 0.99,
  'Start must be on the GP pit straight facing Turn 1');
assert.ok(data.spawnGrid.length > 0 && data.spawnGrid.every((slot: {position: number[]}) =>
  Math.abs(slot.position[0] - 52) < 10 && slot.position[2] < start.p[2]), 'Grid behind start on main straight');
assert.ok(data.turns[0].direction === 'right' && Math.abs(data.turns[0].sApprox - 466) < 25,
  'GP right hairpin missing or short layout selected');
setActiveTrack(id, data as RawTrackJson);
const track = getActiveTrackData(1200);
const root = loadTrackGeometry({ id, meshUrl: track.meshUrl });
// The asphalt polygons extend under the pit divider. Measure the *visible*
// wall separately from the generated barriers used by the physics laps.
root.updateMatrixWorld(true);
const dividers: Mesh[] = [];
root.traverse(obj => {
  if (obj instanceof Mesh && obj.userData.materialName === 'Object6121Mtl.002') {
    for (const material of [obj.material].flat()) material.side = DoubleSide;
    dividers.push(obj);
  }
});
const ray = new Raycaster(new Vector3(), new Vector3(-1, 0, 0), 0, 20);
const gaps: number[] = [];
for (const {s, p, r} of data.samples) {
  if (s > 135 && s < data.metadata.lengthMeters - 190) continue;
  ray.ray.origin.set(p[0], p[1] + 0.5, r[2]);
  const wall = ray.intersectObjects(dividers, false)[0];
  if (wall) gaps.push(r[0] - wall.point.x);
}
assert.ok(gaps.length >= 60, `Only ${gaps.length} pit wall samples found`);
assert.ok(Math.min(...gaps) >= 2, `Guide clips pit wall. Minimum clearance ${Math.min(...gaps).toFixed(2)} m`);
console.log(`PASS  ${gaps.length} pit wall samples, minimum line clearance ${Math.min(...gaps).toFixed(2)} m`);
const ground = trackColliders(root).ground;
const hit = createGroundHit();
// The old road-only conversion continued the road slope under the visible
// grass. The scanned terrain climbs toward the outside of the first hairpin.
for (const [x, height] of [[55, 49.55], [65, 50.24]]) {
  assert.ok(ground?.query(x, -10, 54, hit), 'Missing ground outside Turn 1');
  assert.equal(hit.surface, 'grass');
  assert.ok(Math.abs(hit.height - height) < 0.25, 'Ground has dropped beneath the Turn 1 grass');
}
const aiTrack = aiTrackFor(track);
const offsets = Float64Array.from({ length: aiTrack.n }, (_, i) => aiLineOffsetM(track.getSampleAtDistance(i * aiTrack.ds), 'f1'));

for (const car of ['f12026-car', 'lc26'] as const) {
  const lap = physicsLap(track, root, car, offsets, 0.95, undefined, { line: 'f1' });
  assert.ok(Number.isFinite(lap.lapS), `${car} did not finish the Nurburgring GP lap`);
  assert.equal(lap.wallHits, 0, `${car} still hits a wall on the Nurburgring GP F1 line`);
  assert.ok(lap.maxErrM < 3, `${car} line error ${lap.maxErrM} m`);
  assert.equal(lap.offTrackFrames, 0, `${car} leaves the GP road`);
  console.log(`PASS  ${car}: 0 wall hits, 0 off-track frames (${lap.lapS.toFixed(3)} s)`);
}
