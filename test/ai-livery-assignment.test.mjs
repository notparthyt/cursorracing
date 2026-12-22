import assert from "node:assert/strict";
import test from "node:test";
import { aiDriversFor, aiLiveryCodesFor } from "../src/lib/sim/ai-opponents.ts";
import { carSkin, portedSkinFor } from "../src/lib/cars/car-registry.ts";

test("RB22 AI liveries vary by race and count the player's team toward the two-car cap", () => {
  const drivers = aiDriversFor(11);
  const liveries = aiLiveryCodesFor(drivers, 42, "red-bull");
  const counts = new Map();
  for (const livery of liveries) counts.set(livery, (counts.get(livery) ?? 0) + 1);
  counts.set("red-bull", (counts.get("red-bull") ?? 0) + 1);

  assert.equal(liveries.length, drivers.length);
  assert.ok([...counts.values()].every((count) => count <= 2));
  for (const team of ["red-bull", "mclaren", "mercedes", "ferrari"]) {
    assert.equal(counts.get(team), 2);
  }
  assert.notDeepEqual(liveries, aiLiveryCodesFor(drivers, 43, "red-bull"));

  const mclarenRace = aiLiveryCodesFor(drivers, 43, "mclaren");
  const mclarenCounts = new Map();
  for (const livery of mclarenRace) mclarenCounts.set(livery, (mclarenCounts.get(livery) ?? 0) + 1);
  mclarenCounts.set("mclaren", (mclarenCounts.get("mclaren") ?? 0) + 1);
  assert.ok([...mclarenCounts.values()].every((count) => count <= 2));
  assert.equal(mclarenCounts.get("mclaren"), 2);
});

test("full RB22 grids seat 21 opponents without exceeding two cars per team", () => {
  const drivers = aiDriversFor(21);
  for (const player of ["red-bull", "audi", "williams"]) {
    const skins = aiLiveryCodesFor(drivers, 42, player);
    const grid = [player, ...skins];
    assert.equal(grid.length, 22);
    assert.equal(new Set(grid).size, 11);
    for (const team of new Set(grid)) assert.equal(grid.filter(id => id === team).length, 2);
    assert.deepEqual(skins, aiLiveryCodesFor(drivers, 42, player));
  }
});

test("RB22 skin picker resolves factory paint and the installed team texture maps", () => {
  assert.equal(portedSkinFor("hyper-rb22", carSkin("hyper-rb22", "red-bull")), null);
  assert.deepEqual(portedSkinFor("hyper-rb22", carSkin("hyper-rb22", "mclaren")), {
    baseUrl: "/cars/hyper-rb22/skins/mclaren",
    files: ["paint.png", "decals.png"],
    variant: undefined,
    modelUrl: undefined,
  });
});
