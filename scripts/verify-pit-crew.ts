import assert from "node:assert/strict";
import { createPitCrew } from "../src/lib/render/pit-crew";

const crew = createPitCrew();
assert.equal(crew.group.visible, false, "the crew is hidden outside a pit stop");

crew.update("stop_go", 1 / 60);
assert.equal(crew.group.visible, false, "a stop-and-go penalty does not summon the crew");

crew.update("box_entry", 1 / 60);
assert.equal(crew.group.visible, true, "the crew is ready as the car enters the box");

const worker = crew.group.getObjectByName("PIT_CREW_TYRE_0");
const arm = worker?.getObjectByName("PIT_CREW_ARM_LEFT");
assert.ok(arm, "a tyre technician has an animated arm");
crew.update("service", 1 / 60);
const firstPose = arm.rotation.z;
crew.update("service", 0.1);
assert.notEqual(arm.rotation.z, firstPose, "the crew animates during service");

crew.update("idle", 1 / 60);
assert.equal(crew.group.visible, false, "the crew clears when the stop ends");
crew.dispose();
assert.equal(crew.group.parent, null, "disposing the crew detaches its group");

console.log("Pit crew phase and animation checks passed");
