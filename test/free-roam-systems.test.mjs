import assert from "node:assert/strict";
import test from "node:test";
import {
  buildTownRoadRoutes,
  damageFromImpact,
  enginePowerFactor,
  sampleTownRoad,
  trafficCountForLevel,
  townEventDistanceReward,
  townEventDuration,
} from "../src/lib/free-roam/town-systems.ts";

test("TownBig road edges produce stable centerline routes and samples", () => {
  const road = [
    [0, 0, 0, 8, 0, 0],
    [0, 0, 50, 8, 0, 50],
    [0, 1, 100, 8, 1, 100],
  ];
  const routes = buildTownRoadRoutes([road], 70);
  assert.equal(routes.length, 1);
  assert.equal(routes[0].length, 100);
  const midpoint = sampleTownRoad(routes[0], 75);
  assert.equal(midpoint.x, 5.7);
  assert.equal(midpoint.z, 75);
  assert.ok(Math.abs(midpoint.y - 0.5) < 1e-6);
  assert.ok(Number.isFinite(midpoint.yaw));
  assert.deepEqual(buildTownRoadRoutes([[road[0], [0, 0, 1, 8, 0, 1]]], 70), []);
});

test("traffic presets stay bounded and can be switched off", () => {
  assert.equal(trafficCountForLevel("off", 100), 0);
  assert.equal(trafficCountForLevel("light", 100), 4);
  assert.equal(trafficCountForLevel("normal", 100), 9);
  assert.equal(trafficCountForLevel("heavy", 100), 12);
  assert.equal(trafficCountForLevel("normal", 0), 0);
});

test("impact damage is bounded and disabled cleanly", () => {
  assert.equal(damageFromImpact(1, true), 0);
  assert.equal(damageFromImpact(20, false), 0);
  assert.equal(damageFromImpact(100, true), 24);
  assert.equal(enginePowerFactor(0), 1);
  assert.ok(enginePowerFactor(100) >= 0.45);
});

test("Free Roam events have distinct durations and clean-run scoring", () => {
  assert.equal(townEventDuration("sprint"), 30);
  assert.equal(townEventDuration("clean-run"), 60);
  assert.equal(townEventDistanceReward("sprint", 251.6, false), 252);
  assert.equal(townEventDistanceReward("clean-run", 251.6, true), 252);
  assert.equal(townEventDistanceReward("clean-run", 251.6, false), 0);
});
