import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_KEY_BINDINGS } from "../src/lib/input/bindings.ts";

test("A/D remain steering controls while left/right arrows are reserved for RB22 display pages", () => {
  assert.deepEqual(DEFAULT_KEY_BINDINGS.steerLeft, ["KeyA"]);
  assert.deepEqual(DEFAULT_KEY_BINDINGS.steerRight, ["KeyD"]);
  assert.ok(!DEFAULT_KEY_BINDINGS.steerLeft.includes("ArrowLeft"));
  assert.ok(!DEFAULT_KEY_BINDINGS.steerRight.includes("ArrowRight"));
});
