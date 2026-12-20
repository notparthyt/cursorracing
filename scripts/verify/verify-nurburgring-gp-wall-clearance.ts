/**
 * Nurburgring GP: the two right-wall runs inside the road must not hit a car on the F1 line.
 * Run: npx tsx scripts/verify/verify-nurburgring-gp-wall-clearance.ts
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from '../../src/lib/track-data';
import { aiLineOffsetM } from '../../src/lib/sim/speed-profile';
import { aiTrackFor } from '../../src/lib/sim/ai/ai-track';
import { loadTrackGeometry } from '../lib/glb-geometry';
import { physicsLap } from '../ai/lib/physics-lap';

const id = 'nurburgring_gp_2016';
setActiveTrack(id, JSON.parse(readFileSync(`public/tracks/${id}/track_data.json`, 'utf8')) as RawTrackJson);
const track = getActiveTrackData(1200);
const root = loadTrackGeometry({ id, meshUrl: track.meshUrl });
const aiTrack = aiTrackFor(track);
const offsets = Float64Array.from({ length: aiTrack.n }, (_, i) => aiLineOffsetM(track.getSampleAtDistance(i * aiTrack.ds), 'f1'));

for (const car of ['f12026-car', 'lc26'] as const) {
  const lap = physicsLap(track, root, car, offsets, 0.95, undefined, { line: 'f1' });
  assert.ok(Number.isFinite(lap.lapS), `${car} did not finish the Nurburgring GP lap`);
  assert.equal(lap.wallHits, 0, `${car} still hits a wall on the Nurburgring GP F1 line`);
  assert.equal(lap.offTrackFrames, 0, `${car} leaves the road after the Nurburgring GP wall cuts`);
  console.log(`PASS  ${car}: 0 wall hits, 0 off-track frames (${lap.lapS.toFixed(3)} s)`);
}
