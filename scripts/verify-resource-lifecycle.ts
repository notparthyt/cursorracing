import assert from "node:assert/strict";
import * as THREE from "three";
import { ResourceLifecycleAuditStore } from "../src/lib/render/resource-lifecycle-diagnostics";

class DisposableResource {
  width = 64;
  height = 32;
  private readonly listeners = new Set<() => void>();

  addEventListener(_type: "dispose", listener: () => void): void {
    this.listeners.add(listener);
  }

  removeEventListener(_type: "dispose", listener: () => void): void {
    this.listeners.delete(listener);
  }

  dispose(): void {
    for (const listener of this.listeners) listener();
  }

  setSize(width: number, height: number): void {
    this.width = width;
    this.height = height;
  }

  listenerCount(): number {
    return this.listeners.size;
  }
}

const audit = new ResourceLifecycleAuditStore();
const firstSession = audit.createSession("spa");
const sharedSession = audit.createSession("monaco");
const sharedGeometry = new DisposableResource();

audit.observeResource(firstSession, sharedGeometry, "geometry", "track");
audit.observeResource(sharedSession, sharedGeometry, "geometry", "shared-track-cache");
assert.equal(audit.sessionResources(firstSession).length, 1);
assert.equal(audit.sessionResources(sharedSession).length, 1);
assert.equal((audit.report() as { activeResources: unknown[] }).activeResources.length, 1);
assert.equal(sharedGeometry.listenerCount(), 1);

audit.checkpointAll("loaded");
const target = new DisposableResource();
audit.observeResource(firstSession, target, "render-target", "mirror");
audit.checkpointAll("before-resize");
target.setSize(128, 64);
audit.observeResource(firstSession, target, "render-target", "mirror");
assert.ok((audit.report() as { events: Array<{ event: string }> }).events.some(({ event }) => event === "render-target-resized"));
sharedGeometry.dispose();
assert.equal((audit.report() as { activeResources: unknown[] }).activeResources.length, 1);
target.dispose();
assert.equal((audit.report() as { activeResources: unknown[] }).activeResources.length, 0);

audit.recordAssetRequest("started", "/tracks/spa.glb");
audit.recordAssetRequest("failed", "/tracks/spa.glb");
const report = audit.report() as {
  pendingAssetRequests: unknown[];
  failedAssetLoads: unknown[];
  checkpoints: Array<{ label: string; delta: Record<string, number> }>;
  events: Array<{ event: string }>;
};
assert.equal(report.pendingAssetRequests.length, 0);
assert.equal(report.failedAssetLoads.length, 1);
assert.equal(report.checkpoints[0].label, "loaded");
assert.equal(report.checkpoints[0].delta["activeResources.geometry"], 1);
assert.ok(report.events.some(({ event }) => event === "resource-disposed"));

audit.finishSession(firstSession);
audit.finishSession(sharedSession);
assert.equal(sharedGeometry.listenerCount(), 0);

const endedSession = audit.createSession("spa");
const unowned = new DisposableResource();
audit.observeResource(endedSession, unowned, "geometry", "cached-track");
audit.finishSession(endedSession);
assert.equal((audit.report() as { resourcesWithoutActiveSession: unknown[] }).resourcesWithoutActiveSession.length, 1);
unowned.dispose();
assert.equal((audit.report() as { resourcesWithoutActiveSession: unknown[] }).resourcesWithoutActiveSession.length, 0);

const textureSession = audit.createSession("monaco");
const texture = new THREE.Texture();
let originalUpdateCalls = 0;
const originalOnUpdate = () => originalUpdateCalls++;
texture.onUpdate = originalOnUpdate;
audit.observeResource(textureSession, texture, "texture", "test-texture");
texture.onUpdate?.(texture);
assert.equal(originalUpdateCalls, 1);
assert.ok((audit.report() as { events: Array<{ event: string }> }).events.some(({ event }) => event === "texture-upload-observed"));
texture.dispose();
assert.equal(texture.onUpdate, originalOnUpdate);
audit.finishSession(textureSession);

console.log("resource lifecycle diagnostics verified");
