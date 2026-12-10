import assert from "node:assert/strict";
import test from "node:test";
import { reflectionProbeStride } from "../src/lib/render/car-reflection-probe.ts";

test("high-quality desktop reflections keep full size but update at half the frame rate", () => {
  assert.equal(reflectionProbeStride("high", false), 2);
  assert.equal(reflectionProbeStride("high", true), 2);
});

test("medium and disabled reflection cadences remain unchanged", () => {
  assert.equal(reflectionProbeStride("medium", false), 3);
  assert.equal(reflectionProbeStride("medium", true), 4);
  assert.equal(reflectionProbeStride("off", false), 0);
});
