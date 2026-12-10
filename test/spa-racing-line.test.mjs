import assert from "node:assert/strict";
import test from "node:test";
import { getActiveTrackData } from "../src/lib/track-data.ts";
import { aiLineOffsetM } from "../src/lib/sim/speed-profile.ts";

test("Spa T1 racing line stays centered with road clearance", () => {
  const track = getActiveTrackData();
  const offsetAt = (s) => aiLineOffsetM(track.getSampleAtDistance(s), "f1");
  for (const s of [300, 350, 410, 450, 490]) {
    const sample = track.getSampleAtDistance(s);
    const offsetM = offsetAt(s);
    const roadClearanceM = sample.width / 2 - Math.abs(offsetM);

    assert.ok(Math.abs(offsetM) <= 0.2, `offset at ${s} m is ${offsetM.toFixed(2)} m`);
    assert.ok(roadClearanceM >= 2.2, `road clearance at ${s} m is ${roadClearanceM.toFixed(2)} m`);
  }
});
