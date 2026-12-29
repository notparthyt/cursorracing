import test from "node:test";
import assert from "node:assert/strict";
import { buildTownRoadRoutes } from "../src/lib/free-roam/town-systems.ts";
import { buildTownTrafficJson, createTownTrafficSim } from "../src/lib/free-roam/town-traffic.ts";
import { buildTownStreetEvents } from "../src/lib/free-roam/street-events.ts";

function longTownRoad() {
  return [Array.from({ length: 11 }, (_, i) => [0, 0, i * 50, 8, 0, i * 50])];
}

test("TownBig roads become a valid two-way LibreCorsa lane network", () => {
  const routes = buildTownRoadRoutes(longTownRoad(), 70);
  const json = buildTownTrafficJson(routes);
  assert.equal(json.version, 1);
  assert.equal(json.lanes.length, 2);
  assert.ok(json.lanes.every((lane) => lane.p.length >= 9 && lane.n.length > 0));
  const sim = createTownTrafficSim(routes, 1234);
  const place = routes[0].points[2];
  sim.eye.x = place.x;
  sim.eye.z = place.z;
  sim.player.on = true;
  sim.player.x = place.x;
  sim.player.z = place.z;
  for (let i = 0; i < 250; i++) sim.step(sim.timeS + 0.04);
  const nearby = [];
  assert.ok(sim.near(place.x, place.z, 120, nearby) > 0);
  assert.ok(nearby.every((car) => Number.isFinite(car.x + car.y + car.z + car.v)));
});

test("TownBig creates route sprint splits and speed traps from long roads", () => {
  const routes = buildTownRoadRoutes(longTownRoad(), 70);
  const events = buildTownStreetEvents(routes);
  assert.ok(events.traps.length > 0);
  assert.ok(events.sprints.length > 0);
  const sprint = events.sprints[0];
  assert.equal(sprint.splits.length, 2);
  assert.ok(sprint.lengthM > 400);
  assert.ok(sprint.start.widthM >= 10);
});
