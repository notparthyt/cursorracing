import assert from "node:assert/strict";
import test from "node:test";
import { presetPlan } from "../src/lib/render/adaptive-quality";
import { FLOOD } from "../src/lib/render/lighting-look";

test("Low uses one direct floodlight on the car without enabling Ultra air scattering", () => {
  assert.equal(FLOOD.webglLightsLow, 1);
  assert.equal(presetPlan("low", 1).volumetric, undefined);
});
