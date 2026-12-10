import assert from "node:assert/strict";
import test from "node:test";
import { CarHeadlights } from "../src/lib/render/car-headlights.ts";
import { rearFlapOpenInWet } from "../src/lib/sim/wet-tyres.ts";

test("RB22 uses its authored rear lights without a duplicate centre flare", () => {
  const lights = new CarHeadlights("hyper-rb22", { lightsOnly: true });
  assert.equal(lights.group.getObjectByName("rear-signal-flare"), undefined);
  lights.dispose();
});

test("shared F1 signals dim ERS by day and blink in darkness and rain", () => {
  const lights = new CarHeadlights("lc26", { lightsOnly: true });
  const status = lights.group.getObjectByName("ers-status-flare");
  const warning = lights.group.getObjectByName("yellow-warning-flare");
  const rear = lights.group.getObjectByName("rear-signal-flare");
  assert.ok(status);
  assert.ok(warning);
  assert.ok(rear);

  lights.setSignalLights({ ersDeploying: true, yellowWarning: false, rainIntensity: 0, skyLight: 1, timeSeconds: 0 });
  assert.equal(status.visible, true);
  assert.equal(status.material.opacity, 0.28);

  lights.setSignalLights({ ersDeploying: true, yellowWarning: false, rainIntensity: 0, skyLight: 0, timeSeconds: 0.3 });
  assert.equal(status.visible, false);
  lights.setSignalLights({ ersDeploying: true, yellowWarning: false, rainIntensity: 0.6, skyLight: 1, timeSeconds: 0 });
  assert.equal(status.visible, true);

  lights.setEnabled(false, false, undefined, false, { rainIntensity: 0.6, timeSeconds: 0 });
  assert.equal(rear.visible, true);
  lights.setEnabled(false, false, undefined, false, { rainIntensity: 0.6, timeSeconds: 0.3 });
  assert.equal(rear.visible, false);

  lights.setSignalLights({ ersDeploying: false, yellowWarning: true, rainIntensity: 0, skyLight: 1, timeSeconds: 0 });
  assert.equal(warning.visible, true);
  lights.setSignalLights({ ersDeploying: false, yellowWarning: true, rainIntensity: 0, skyLight: 1, timeSeconds: 0.3 });
  assert.equal(warning.visible, false);
  lights.dispose();
});

test("requested replay and opponent DRS is closed at the wetness safety threshold", () => {
  assert.equal(rearFlapOpenInWet(true, 0.24), true);
  assert.equal(rearFlapOpenInWet(true, 0.25), false);
  assert.equal(rearFlapOpenInWet(true, 0.8), false);
  assert.equal(rearFlapOpenInWet(false, 0), false);
});
