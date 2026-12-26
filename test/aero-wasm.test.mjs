import assert from "node:assert/strict";
import test from "node:test";
import { F12026_CAR_CONFIG } from "../src/lib/sim/f12026-car/F12026CarConfig.ts";
import { LC25_CAR_CONFIG } from "../src/lib/sim/f12025-car/Lc25Config.ts";
import { aeroWasmAvailable, evaluateAeroMapWasm } from "../src/lib/sim/wasm/aero-kernel.ts";
import { evaluateAeroMapJs } from "../src/lib/sim/wasm/aero-map.ts";

test("Rust aero interpolation matches the TypeScript solver across both F1 maps", () => {
  assert.equal(aeroWasmAvailable(), true);
  for (const map of [F12026_CAR_CONFIG.aero.rhMap, LC25_CAR_CONFIG.aero.rhMap]) {
    assert.ok(map);
    const a = {cl:0, cd:0, balance:0}, b = {...a};
    for (let i = 0; i < 20000; i++) {
      const front = -0.03 + ((i * 7919) % 20011) / 20011 * 0.25;
      const rear = -0.03 + ((i * 3571) % 20021) / 20021 * 0.25;
      evaluateAeroMapJs(map, front, rear, a);
      assert.equal(evaluateAeroMapWasm(map, front, rear, b), true);
      for (const k of ["cl", "cd", "balance"]) assert.ok(Math.abs(a[k] - b[k]) < 1e-12, k);
    }
  }
});
