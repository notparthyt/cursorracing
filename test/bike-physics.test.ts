import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { BIKE_STEP, bikeAiInput, newBikeState, stepBike } from "../src/lib/bikes/bike-physics";
import { bikeTrackSampler } from "../src/lib/bikes/bike-track";
import type { RawTrackJson } from "../src/lib/track-json";

test("bike accelerates, shifts, leans and brakes", () => {
  const b = newBikeState();
  const input = { throttle: 1, frontBrake: 0, rearBrake: 0, steer: 0 };
  for (let i = 0; i < 1200; i++) stepBike(b, input, 0, 8);
  const speed = b.speed;
  assert.ok(speed > 30); assert.ok(b.gear > 1);
  for (let i = 0; i < 120; i++) stepBike(b, { ...input, throttle: 0, frontBrake: 1, steer: 0.3 }, 0, 8);
  assert.ok(b.speed < speed); assert.ok(b.lean > 0); assert.ok(b.frontBrakeTemp > 100);
});

test("AI follows a circuit with a braking envelope", () => {
  const raw = JSON.parse(readFileSync("public/tracks/nurburgring_gp_2016/track_data.json", "utf8")) as RawTrackJson;
  const track = bikeTrackSampler(raw), b = newBikeState();
  let falls = 0;
  for (let i = 0; i < 120 * 190; i++) {
    const k = track.curvature(b.s), ahead = track.curvature(b.s + Math.max(8, b.speed * 0.25));
    const old = b.fallen;
    stepBike(b, bikeAiInput(b, (k + ahead) * 0.5, ahead, track.targetSpeed(b.s)), k, track.at(b.s).width, BIKE_STEP);
    if (!old && b.fallen) falls++;
  }
  assert.ok(b.distance > track.length, "AI should complete a lap");
  assert.equal(falls, 0);
});
