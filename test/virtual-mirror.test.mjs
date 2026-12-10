import assert from "node:assert/strict";
import test from "node:test";
import {
  ALL_CAMERA_MODES,
  CAMERA_MODES,
  virtualMirrorOverlayShouldDraw,
  virtualMirrorShouldRender,
  virtualMirrorShouldShow,
  wingMirrorsShouldUpdate,
} from "../src/lib/render/camera-modes.ts";

test("rear-view mirror is available in every camera mode", () => {
  for (const mode of ALL_CAMERA_MODES) {
    assert.equal(virtualMirrorShouldShow(CAMERA_MODES[mode], "auto", false, true), true, `${mode} shows rear view`);
    assert.equal(
      virtualMirrorShouldRender(CAMERA_MODES[mode], "auto", false, true, true, false, false, 1280),
      true,
      `${mode} renders rear view`,
    );
    assert.equal(wingMirrorsShouldUpdate(false, false), true, `${mode} keeps physical mirrors live`);
  }
});

test("mirror visibility respects explicit Off, VR and podium gates, but not viewport width", () => {
  const view = CAMERA_MODES.chase;
  assert.equal(virtualMirrorShouldShow(view, "off", true, false), false);
  assert.equal(virtualMirrorShouldRender(view, "auto", false, false, true, true, false, 1280), false);
  assert.equal(virtualMirrorShouldRender(view, "auto", false, false, true, false, true, 1280), false);
  assert.equal(virtualMirrorShouldRender(view, "auto", false, false, true, false, false, 639), true);
  assert.equal(virtualMirrorShouldRender(view, "auto", false, false, true, false, false, 1280), true);
});

test("live wing mirrors are disabled only for VR or Low graphics", () => {
  assert.equal(wingMirrorsShouldUpdate(false, false), true);
  assert.equal(wingMirrorsShouldUpdate(true, false), false);
  assert.equal(wingMirrorsShouldUpdate(false, true), false);
});

test("center rear-view overlay is shown only during live driving, not replay playback", () => {
  const replayMirrorFeedOn = virtualMirrorShouldRender(CAMERA_MODES.chase, "always", false, false, true, false, false, 1280);
  assert.equal(replayMirrorFeedOn, true, "the rear-view texture remains available to replay views");
  assert.equal(virtualMirrorOverlayShouldDraw(true, true, false), true);
  assert.equal(virtualMirrorOverlayShouldDraw(true, false, true), false);
  assert.equal(virtualMirrorOverlayShouldDraw(true, true, true), false);
  assert.equal(virtualMirrorOverlayShouldDraw(replayMirrorFeedOn, false, true), false);
  assert.equal(virtualMirrorOverlayShouldDraw(false, true, false), false);
});
