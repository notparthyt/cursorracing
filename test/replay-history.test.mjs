import assert from "node:assert/strict";
import test from "node:test";
import { ReplayBuffer } from "../src/lib/sim/replay-buffer.ts";

const carState = (timeS) => ({
  id: "player",
  x: timeS,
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
});

test("the default replay history keeps the opening of a 22-minute race", () => {
  const replay = new ReplayBuffer({ hz: 1 });
  for (let timeS = 0; timeS <= 22 * 60; timeS++) {
    replay.push(timeS, [carState(timeS)]);
  }

  assert.equal(replay.startS, 0);
  assert.equal(replay.endS, 22 * 60);
});
