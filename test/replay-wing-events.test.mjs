import assert from "node:assert/strict";
import test from "node:test";
import { ReplayBuffer } from "../src/lib/sim/replay-buffer.ts";

const carState = (signals = {}) => ({
  id: "player",
  x: 0,
  y: 0,
  z: 0,
  qx: 0,
  qy: 0,
  qz: 0,
  qw: 1,
  speedKmh: 100,
  steer: 0,
  throttle: 1,
  brake: 0,
  gear: 6,
  rpm: 10000,
  ...signals,
});

test("replay poses preserve discrete aero, ERS, and warning-light signals", () => {
  const replay = new ReplayBuffer({ maxSeconds: 1, hz: 20 });
  replay.push(0, [carState()]);
  replay.push(0.05, [carState({ drsOpen: true, ersDeploying: true, yellowLights: true })]);

  const before = replay.frameAt(0.024)?.cars[0];
  const after = replay.frameAt(0.026)?.cars[0];
  assert.equal(before?.drsOpen, false);
  assert.equal(before?.ersDeploying, false);
  assert.equal(before?.yellowLights, false);
  assert.equal(after?.drsOpen, true);
  assert.equal(after?.ersDeploying, true);
  assert.equal(after?.yellowLights, true);
});

test("wing transitions retain exact timestamps and reconstruct state between pose samples", () => {
  const replay = new ReplayBuffer({ maxSeconds: 10, hz: 20 });
  replay.push(0, [carState()]);
  replay.recordWingState(0.012, true, true);
  replay.recordWingState(0.026, false, false);
  replay.push(0.05, [carState()]);

  assert.deepEqual(replay.wingEvents(), [
    { timeS: 0.012, wing: "front", open: true },
    { timeS: 0.012, wing: "rear", open: true },
    { timeS: 0.026, wing: "front", open: false },
    { timeS: 0.026, wing: "rear", open: false },
  ]);
  assert.deepEqual(replay.wingStateAt(0.025), { frontOpen: true, rearOpen: true });
  assert.deepEqual(replay.wingStateAt(0.026), { frontOpen: false, rearOpen: false });
});

test("wing transitions truncate and prune with their replay window", () => {
  const replay = new ReplayBuffer({ maxSeconds: 2, hz: 20 });
  replay.push(0, [carState()]);
  replay.push(0.05, [carState()]);
  replay.push(0.1, [carState()]);
  replay.recordWingState(0.02, true, true);
  replay.recordWingState(0.04, false, false);
  replay.recordWingState(0.08, true, true);
  replay.recordWingState(0.12, false, false);

  replay.truncateAfter(0.1);
  assert.equal(replay.wingEvents().length, 6);
  assert.deepEqual(replay.wingStateAt(0.09), { frontOpen: true, rearOpen: true });
  replay.recordWingState(0.11, false, false);
  replay.push(0.15, [carState()]);
  assert.equal(replay.wingEvents().length, 8);

  const short = new ReplayBuffer({ maxSeconds: 1, hz: 1 });
  short.push(0, [carState()]);
  short.recordWingState(0.5, true, true);
  short.push(1, [carState()]);
  short.recordWingState(1.5, false, false);
  short.push(2, [carState()]);
  assert.deepEqual(short.wingEvents(), [{ timeS: 1.5, wing: "front", open: false }, { timeS: 1.5, wing: "rear", open: false }]);
  assert.deepEqual(short.wingStateAt(1.25), { frontOpen: true, rearOpen: true });
  short.clear();
  assert.deepEqual(short.wingEvents(), []);
  assert.deepEqual(short.wingStateAt(1), { frontOpen: false, rearOpen: false });
});
