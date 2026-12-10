import type * as THREE from "three";

type DetailValue = string | number | boolean | null;
type Details = Record<string, DetailValue>;
type ResourceKind = "geometry" | "material" | "texture" | "render-target" | "pmrem-generator" | "other";

interface LifecycleEvent {
  elapsedMs: number;
  at: string;
  sessionId: string | null;
  event: string;
  id?: string;
  kind?: string;
  owner?: string;
  details?: Details;
}

interface ResourceRecord {
  id: string;
  sessionId: string;
  sessionIds: string[];
  kind: ResourceKind;
  owners: string[];
  ownerOverflow: number;
  firstSeenAt: string;
  observationEndedAt: string | null;
  resourceRef: WeakRef<object>;
  disposeListener: (() => void) | null;
  details: Details;
}

interface WorkerRecord {
  id: string;
  sessionId: string | null;
  script: string;
  createdAt: string;
  pendingJobs: number | null;
}

interface SessionRecord {
  id: string;
  trackId: string;
  createdAt: string;
  disposedAt: string | null;
  rendererId: string | null;
  canvasId: string | null;
  contextId: string | null;
  rendererActive: boolean;
}

interface SessionSnapshot {
  sessionId: string;
  renderer: {
    geometries: number;
    textures: number;
    calls: number;
    triangles: number;
    canvasWidth: number;
    canvasHeight: number;
  } | null;
  activeResources: Record<string, number>;
  renderTargets: Array<{ id: string; owner: string; width: number; height: number; samples: number }>;
  shadowMap: { width: number; height: number } | null;
  composer: {
    input: { width: number; height: number; samples: number } | null;
    output: { width: number; height: number; samples: number } | null;
  };
}

interface LifecycleCheckpoint {
  at: string;
  elapsedMs: number;
  label: string;
  delta: Record<string, number>;
  counts: Record<string, number>;
  sessions: SessionSnapshot[];
}

interface ResourceAuditApi {
  checkpoint(label?: string): void;
  report(): string;
  download(): void;
}

interface AuditWindow extends Window {
  __lcResourceLifecycleStore?: ResourceLifecycleAuditStore;
  __lcResourceAudit?: ResourceAuditApi;
}

interface ResourceEventTarget {
  addEventListener(type: "dispose", listener: () => void): void;
  removeEventListener?(type: "dispose", listener: () => void): void;
}

interface TargetDescriptor {
  target: object | null;
  owner: string;
  kind?: ResourceKind;
  width?: number;
  height?: number;
}

const MAX_EVENTS = 4_000;
const MAX_CHECKPOINTS = 120;
const MAX_FAILED_ASSETS = 100;
const asObject = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" ? (value as Record<string, unknown>) : null;

function cleanDetails(values: Record<string, unknown>): Details {
  const clean: Details = {};
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "string") clean[key] = value.slice(0, 240);
    else if (typeof value === "number" && Number.isFinite(value)) clean[key] = value;
    else if (typeof value === "boolean" || value === null) clean[key] = value;
  }
  return clean;
}

function dimensionsOf(resource: object): Details {
  const item = resource as Record<string, unknown>;
  const dimensions: Record<string, unknown> = {};
  for (const key of ["name", "type", "width", "height", "samples", "format", "colorSpace", "generateMipmaps"]) {
    const value = item[key];
    if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") dimensions[key] = value;
  }
  if (item.isTexture === true) {
    const image = asObject(item.image) ?? asObject(asObject(item.source)?.data);
    const width = image?.width ?? image?.naturalWidth ?? image?.videoWidth;
    const height = image?.height ?? image?.naturalHeight ?? image?.videoHeight;
    if (typeof width === "number") dimensions.width = width;
    if (typeof height === "number") dimensions.height = height;
    dimensions.mipLevels = Array.isArray(item.mipmaps) ? item.mipmaps.length : null;
  }
  return cleanDetails(dimensions);
}

function formatTarget(target: object | null): { width: number; height: number; samples: number } | null {
  if (!target) return null;
  const item = target as { width?: number; height?: number; samples?: number };
  return {
    width: Number(item.width) || 0,
    height: Number(item.height) || 0,
    samples: Number(item.samples) || 0,
  };
}

export class ResourceLifecycleAuditStore {
  private readonly startedAt = performance.now();
  private readonly startedIso = new Date().toISOString();
  private readonly events: LifecycleEvent[] = [];
  private readonly checkpoints: LifecycleCheckpoint[] = [];
  private readonly sessions = new Map<string, SessionRecord>();
  private readonly providers = new Map<string, () => SessionSnapshot>();
  private readonly activeResources = new Map<string, ResourceRecord>();
  private readonly activeWorkers = new Map<string, WorkerRecord>();
  private readonly workerPools = new Map<string, { owner: string; state: string; details: Details; updatedAt: string }>();
  private readonly activeBlobUrls = new Map<string, { id: string; sessionId: string | null }>();
  private readonly pendingAssets = new Map<string, { sessionId: string | null; url: string }>();
  private readonly pendingTracks = new Map<string, { sessionId: string; generation: number; url: string }>();
  private readonly objectIds = new WeakMap<object, string>();
  private readonly watchedResources = new WeakSet<object>();
  private readonly textureHooks = new WeakMap<object, { previous: THREE.Texture["onUpdate"]; wrapper: THREE.Texture["onUpdate"] }>();
  private readonly workerIds = new WeakMap<object, string>();
  private readonly workerListeners = new WeakMap<object, { error: EventListener; messageError: EventListener }>();
  private readonly eventTotals: Record<string, number> = {};
  private lastCheckpointTotals: Record<string, number> = {};
  private lastCheckpointResourceCounts: Record<string, number> = {};
  private nextId = 1;
  private hooksInstalled = false;
  private activeSessionOrder: string[] = [];

  private elapsedMs(): number {
    return Math.max(0, Math.round(performance.now() - this.startedAt));
  }

  private emit(
    event: string,
    options: { sessionId?: string | null; id?: string; kind?: string; owner?: string; details?: Record<string, unknown> } = {}
  ): void {
    this.eventTotals[event] = (this.eventTotals[event] ?? 0) + 1;
    this.events.push({
      elapsedMs: this.elapsedMs(),
      at: new Date().toISOString(),
      sessionId: options.sessionId ?? null,
      event,
      ...(options.id ? { id: options.id } : {}),
      ...(options.kind ? { kind: options.kind } : {}),
      ...(options.owner ? { owner: options.owner } : {}),
      ...(options.details ? { details: cleanDetails(options.details) } : {}),
    });
    if (this.events.length > MAX_EVENTS) this.events.splice(0, this.events.length - MAX_EVENTS);
  }

  private identity(object: object, prefix: string): string {
    let id = this.objectIds.get(object);
    if (!id) {
      id = `${prefix}-${String(this.nextId++).padStart(6, "0")}`;
      this.objectIds.set(object, id);
    }
    return id;
  }

  private currentSessionId(): string | null {
    const active = this.activeSessionOrder.filter((id) => this.sessions.get(id)?.disposedAt === null);
    return active.length === 1 ? active[0] : null;
  }

  currentSessionIdForDiagnostics(): string | null {
    return this.currentSessionId();
  }

  sessionResources(sessionId: string): ResourceRecord[] {
    return Array.from(this.activeResources.values()).filter((resource) => resource.sessionIds.includes(sessionId));
  }

  createSession(trackId: string): string {
    const id = `drive-${Date.now().toString(36)}-${String(this.nextId++).padStart(4, "0")}`;
    this.sessions.set(id, {
      id,
      trackId,
      createdAt: new Date().toISOString(),
      disposedAt: null,
      rendererId: null,
      canvasId: null,
      contextId: null,
      rendererActive: false,
    });
    this.activeSessionOrder.push(id);
    if (this.sessions.size > 80) {
      const oldest = Array.from(this.sessions.values()).find((item) => item.disposedAt !== null);
      if (oldest) this.sessions.delete(oldest.id);
    }
    this.emit("session-created", { sessionId: id, details: { trackId } });
    return id;
  }

  rendererCreated(
    sessionId: string,
    renderer: THREE.WebGLRenderer,
    canvas: HTMLCanvasElement,
    context: WebGLRenderingContext | WebGL2RenderingContext
  ): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    session.rendererId = this.identity(renderer, "renderer");
    session.canvasId = this.identity(canvas, "canvas");
    session.contextId = this.identity(context, "context");
    session.rendererActive = true;
    this.emit("renderer-created", {
      sessionId,
      id: session.rendererId,
      details: { canvasId: session.canvasId, contextId: session.contextId },
    });
    this.emit("webgl-context-created", { sessionId, id: session.contextId, details: { canvasId: session.canvasId } });
    const active = [...this.sessions.values()].filter((item) => item.rendererActive);
    if (active.length > 1) {
      this.emit("multiple-active-drive-renderers", {
        sessionId,
        details: { activeCount: active.length, sessionIds: active.map((item) => item.id).join(",") },
      });
    }
  }

  rendererCreationFailed(sessionId: string, error: unknown): void {
    this.emit("renderer-creation-failed", {
      sessionId,
      details: { message: error instanceof Error ? error.message : String(error) },
    });
  }

  contextEvent(sessionId: string, state: "lost" | "restored"): void {
    this.emit(`webgl-context-${state}`, { sessionId });
  }

  rendererDisposed(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session) return;
    const hadRenderer = session.rendererActive;
    if (hadRenderer) {
      session.rendererActive = false;
      this.emit("renderer-disposed", {
        sessionId,
        id: session.rendererId ?? undefined,
        details: { canvasId: session.canvasId ?? "" },
      });
    }
    for (const [key, resource] of this.activeResources) {
      if (!resource.sessionIds.includes(sessionId)) continue;
      resource.sessionIds = resource.sessionIds.filter((id) => id !== sessionId);
      if (resource.sessionIds.length === 0) resource.observationEndedAt = new Date().toISOString();
      this.emit("resource-observation-ended", {
        sessionId,
        id: resource.id,
        kind: resource.kind,
        owner: resource.owners.join(","),
        details: {
          reason: hadRenderer ? "renderer-disposed" : "session-disposed",
          stillObservedBy: resource.sessionIds.join(","),
          ...resource.details,
        },
      });
    }
  }

  finishSession(sessionId: string): void {
    const session = this.sessions.get(sessionId);
    if (!session || session.disposedAt) return;
    this.rendererDisposed(sessionId);
    this.providers.delete(sessionId);
    session.disposedAt = new Date().toISOString();
    this.emit("drive-session-disposed", { sessionId, details: { trackId: session.trackId } });
    this.activeSessionOrder = this.activeSessionOrder.filter((id) => id !== sessionId);
  }

  setSnapshotProvider(sessionId: string, provider: () => SessionSnapshot): void {
    this.providers.set(sessionId, provider);
  }

  observeResource(sessionId: string | null, resource: object, kind: ResourceKind, owner: string): string | null {
    if (!sessionId) return null;
    const id = this.identity(resource, "resource");
    const key = id;
    let record = this.activeResources.get(key);
    const nextDetails = dimensionsOf(resource);
    if (!record) {
      record = {
        id,
        sessionId,
        sessionIds: [sessionId],
        kind,
        owners: [owner],
        ownerOverflow: 0,
        firstSeenAt: new Date().toISOString(),
        observationEndedAt: null,
        resourceRef: new WeakRef(resource),
        disposeListener: null,
        details: nextDetails,
      };
      this.activeResources.set(key, record);
      this.emit("resource-first-seen", { sessionId, id, kind, owner, details: record.details });
    } else {
      if (!record.sessionIds.includes(sessionId)) {
        record.sessionIds.push(sessionId);
        this.emit("resource-shared-with-session", { sessionId, id, kind, owner, details: { firstSessionId: record.sessionId } });
      }
      if (!record.owners.includes(owner)) {
        if (record.owners.length < 24) record.owners.push(owner);
        else record.ownerOverflow++;
      }
      const previousDetails = record.details;
      if (
        kind === "render-target" &&
        (previousDetails.width !== nextDetails.width ||
          previousDetails.height !== nextDetails.height ||
          previousDetails.samples !== nextDetails.samples)
      ) {
        this.emit("render-target-resized", {
          sessionId,
          id,
          owner,
          details: {
            previousWidth: previousDetails.width ?? null,
            previousHeight: previousDetails.height ?? null,
            previousSamples: previousDetails.samples ?? null,
            width: nextDetails.width ?? null,
            height: nextDetails.height ?? null,
            samples: nextDetails.samples ?? null,
          },
        });
      }
      record.details = nextDetails;
      record.observationEndedAt = null;
    }

    if (!this.watchedResources.has(resource) && typeof (resource as Partial<ResourceEventTarget>).addEventListener === "function") {
      const eventTarget = resource as ResourceEventTarget;
      const listener = () => this.disposeResourceKey(key, "dispose-event");
      eventTarget.addEventListener("dispose", listener);
      this.watchedResources.add(resource);
      record.disposeListener = listener;
    }
    if (kind === "texture") this.watchTexture(sessionId, resource as THREE.Texture, id);
    return id;
  }

  private watchTexture(sessionId: string, texture: THREE.Texture, id: string): void {
    if (this.textureHooks.has(texture)) return;
    const previous = texture.onUpdate;
    const wrapper: THREE.Texture["onUpdate"] = (updated) => {
      this.emit("texture-upload-observed", {
        sessionId: this.currentSessionId() ?? sessionId,
        id,
        details: dimensionsOf(updated),
      });
      previous?.call(updated, updated);
    };
    texture.onUpdate = wrapper;
    this.textureHooks.set(texture, { previous, wrapper });
  }

  disposeResource(resource: object, reason: string): void {
    const id = this.objectIds.get(resource);
    if (id) this.disposeResourceKey(id, reason);
  }

  private disposeResourceKey(key: string, reason: string): void {
    const record = this.activeResources.get(key);
    if (!record) return;
    this.activeResources.delete(key);
    const resource = record.resourceRef.deref() as ResourceEventTarget | undefined;
    if (resource && record.disposeListener) {
      resource.removeEventListener?.("dispose", record.disposeListener);
      this.watchedResources.delete(resource as object);
    }
    if (resource) {
      const texture = resource as THREE.Texture;
      const hook = this.textureHooks.get(texture);
      if (hook) {
        if (texture.onUpdate === hook.wrapper) texture.onUpdate = hook.previous;
        this.textureHooks.delete(texture);
      }
    }
    this.emit("resource-disposed", {
      sessionId: record.sessionId,
      id: record.id,
      kind: record.kind,
      owner: record.owners.join(","),
      details: { sessionIds: record.sessionIds.join(","), reason, ...record.details },
    });
  }

  private pruneCollectedResources(): void {
    for (const [id, resource] of this.activeResources) {
      if (resource.resourceRef.deref()) continue;
      this.activeResources.delete(id);
      this.emit("resource-collected-without-dispose", {
        sessionId: resource.sessionId,
        id,
        kind: resource.kind,
        owner: resource.owners.join(","),
        details: { sessionIds: resource.sessionIds.join(","), ...resource.details },
      });
    }
  }

  observeTree(sessionId: string, scene: THREE.Object3D): void {
    const textures = new Map<object, Set<string>>();
    const collect = (value: unknown, seen: Set<object>, found: Set<object>, depth: number): void => {
      if (!value || typeof value !== "object" || seen.has(value as object) || depth > 3) return;
      const object = value as Record<string, unknown>;
      if (object.isTexture === true) {
        found.add(object);
        return;
      }
      seen.add(object);
      if (Array.isArray(value)) {
        for (const item of value) collect(item, seen, found, depth + 1);
      } else if (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null) {
        for (const item of Object.values(object)) collect(item, seen, found, depth + 1);
      }
    };

    scene.traverse((object) => {
      const renderable = object as THREE.Mesh;
      if (renderable.geometry?.isBufferGeometry) {
        this.observeResource(sessionId, renderable.geometry, "geometry", object.name || object.type);
      }
      const materials = Array.isArray(renderable.material) ? renderable.material : renderable.material ? [renderable.material] : [];
      for (const material of materials) {
        this.observeResource(sessionId, material, "material", object.name || object.type);
        const materialFields = material as THREE.Material & Record<string, unknown>;
        const materialTextures = new Set<object>();
        for (const key of [
          "map",
          "alphaMap",
          "aoMap",
          "bumpMap",
          "displacementMap",
          "emissiveMap",
          "envMap",
          "lightMap",
          "metalnessMap",
          "normalMap",
          "roughnessMap",
          "specularMap",
          "gradientMap",
          "matcap",
          "uniforms",
        ]) {
          collect(materialFields[key], new Set(), materialTextures, 0);
        }
        const owner = `${object.name || object.type}/${material.name || material.type}`;
        for (const texture of materialTextures) {
          const owners = textures.get(texture) ?? new Set<string>();
          owners.add(owner);
          textures.set(texture, owners);
        }
      }
    });
    const sceneState = scene as THREE.Scene;
    if (sceneState.isScene && sceneState.environment?.isTexture) {
      const owners = textures.get(sceneState.environment) ?? new Set<string>();
      owners.add("scene-environment");
      textures.set(sceneState.environment, owners);
    }
    if (sceneState.isScene && sceneState.background && (sceneState.background as THREE.Texture).isTexture) {
      const texture = sceneState.background as THREE.Texture;
      const owners = textures.get(texture) ?? new Set<string>();
      owners.add("scene-background");
      textures.set(texture, owners);
    }
    for (const [texture, owners] of textures) {
      for (const owner of owners) this.observeResource(sessionId, texture, "texture", owner);
    }
  }

  recordEvent(event: string, sessionId?: string | null, details?: Record<string, unknown>): void {
    this.emit(event, { sessionId: sessionId ?? this.currentSessionId(), details });
  }

  recordTrackEvent(
    sessionId: string,
    event: "started" | "completed" | "failed" | "invalidated" | "late-result-disposed" | "scenery-attached" | "scenery-disposed",
    generation: number,
    url?: string,
    details?: Record<string, unknown>
  ): void {
    const key = `${sessionId}/${generation}`;
    if (event === "started") this.pendingTracks.set(key, { sessionId, generation, url: url ?? "" });
    else if (event === "completed" || event === "failed" || event === "invalidated") this.pendingTracks.delete(key);
    this.emit(`track-${event}`, { sessionId, details: { generation, ...(url ? { url } : {}), ...details } });
    if (event === "completed") this.checkpointAll("track-loaded");
  }

  recordAssetRequest(state: "started" | "completed" | "failed", url: string): void {
    let sessionId = this.currentSessionId();
    if (state === "started") {
      this.pendingAssets.set(`asset-${this.nextId++}`, { sessionId, url });
    } else {
      const match = [...this.pendingAssets.entries()].find(([, item]) => item.sessionId === sessionId && item.url === url)
        ?? [...this.pendingAssets.entries()].find(([, item]) => item.url === url);
      if (match) {
        sessionId = match[1].sessionId;
        this.pendingAssets.delete(match[0]);
      }
    }
    this.emit(`asset-${state}`, { sessionId, details: { url } });
  }

  workerCreated(worker: Worker, script: string): string {
    const id = this.identity(worker, "worker");
    const sessionId = this.currentSessionId();
    this.workerIds.set(worker, id);
    this.activeWorkers.set(id, {
      id,
      sessionId,
      script,
      createdAt: new Date().toISOString(),
      pendingJobs: null,
    });
    this.emit("worker-created", { sessionId, id, owner: script, details: { script } });
    const errorListener: EventListener = (rawEvent) => {
      const event = rawEvent as ErrorEvent;
      this.emit("worker-error", {
        sessionId,
        id,
        owner: script,
        details: { message: event.message || "worker-error" },
      });
    };
    const messageErrorListener: EventListener = () =>
      this.emit("worker-message-error", { sessionId, id, owner: script });
    worker.addEventListener("error", errorListener);
    worker.addEventListener("messageerror", messageErrorListener);
    this.workerListeners.set(worker, { error: errorListener, messageError: messageErrorListener });
    return id;
  }

  workerPendingJobs(worker: Worker, pendingJobs: number): void {
    const id = this.workerIds.get(worker);
    const record = id ? this.activeWorkers.get(id) : null;
    if (!record || record.pendingJobs === pendingJobs) return;
    record.pendingJobs = pendingJobs;
    this.emit("worker-pending-jobs", { sessionId: record.sessionId, id, details: { pendingJobs } });
  }

  workerTerminated(worker: Worker): void {
    const id = this.workerIds.get(worker);
    const record = id ? this.activeWorkers.get(id) : null;
    if (!record) return;
    const listeners = this.workerListeners.get(worker);
    if (listeners) {
      worker.removeEventListener("error", listeners.error);
      worker.removeEventListener("messageerror", listeners.messageError);
      this.workerListeners.delete(worker);
    }
    this.activeWorkers.delete(record.id);
    this.emit("worker-terminated", { sessionId: record.sessionId, id: record.id, owner: record.script });
  }

  workerPool(event: string, owner: string, details: Record<string, unknown>): void {
    this.workerPools.set(owner, {
      owner,
      state: event,
      details: cleanDetails(details),
      updatedAt: new Date().toISOString(),
    });
    this.emit(event, { sessionId: this.currentSessionId(), owner, details });
  }

  blobCreated(url: string): void {
    const id = `blob-${String(this.nextId++).padStart(6, "0")}`;
    const sessionId = this.currentSessionId();
    this.activeBlobUrls.set(url, { id, sessionId });
    this.emit("blob-url-created", { sessionId, id, details: { url } });
  }

  blobRevoked(url: string): void {
    const blob = this.activeBlobUrls.get(url);
    if (!blob) return;
    this.activeBlobUrls.delete(url);
    this.emit("blob-url-revoked", { sessionId: blob.sessionId, id: blob.id, details: { url } });
  }

  checkpointAll(label: string): void {
    this.pruneCollectedResources();
    const sessions: SessionSnapshot[] = [];
    for (const [sessionId, provider] of this.providers) {
      try {
        sessions.push(provider());
      } catch (error) {
        this.emit("checkpoint-failed", {
          sessionId,
          details: { message: error instanceof Error ? error.message : String(error) },
        });
      }
    }
    const delta: Record<string, number> = {};
    for (const [name, total] of Object.entries(this.eventTotals)) {
      delta[name] = total - (this.lastCheckpointTotals[name] ?? 0);
    }
    this.lastCheckpointTotals = { ...this.eventTotals };
    const currentCounts: Record<string, number> = {};
    for (const resource of this.activeResources.values()) {
      const key = resource.sessionIds.length
        ? `activeResources.${resource.kind}`
        : `resourcesWithoutActiveSession.${resource.kind}`;
      currentCounts[key] = (currentCounts[key] ?? 0) + 1;
    }
    currentCounts.activeWorkers = this.activeWorkers.size;
    currentCounts.activeBlobUrls = this.activeBlobUrls.size;
    currentCounts.pendingTrackLoads = this.pendingTracks.size;
    currentCounts.pendingAssetRequests = this.pendingAssets.size;
    for (const key of new Set([...Object.keys(currentCounts), ...Object.keys(this.lastCheckpointResourceCounts)])) {
      delta[key] = (currentCounts[key] ?? 0) - (this.lastCheckpointResourceCounts[key] ?? 0);
    }
    this.lastCheckpointResourceCounts = currentCounts;
    this.checkpoints.push({ at: new Date().toISOString(), elapsedMs: this.elapsedMs(), label, delta, counts: currentCounts, sessions });
    if (this.checkpoints.length > MAX_CHECKPOINTS) this.checkpoints.shift();
  }

  report(): object {
    this.pruneCollectedResources();
    const activeByKind: Record<string, number> = {};
    const activeResources = [];
    const resourcesWithoutActiveSession = [];
    const resourcesWithoutActiveSessionByKind: Record<string, number> = {};
    for (const resource of this.activeResources.values()) {
      const serialized = {
        id: resource.id,
        sessionId: resource.sessionId,
        sessionIds: resource.sessionIds,
        kind: resource.kind,
        owners: resource.owners,
        ownerOverflow: resource.ownerOverflow,
        firstSeenAt: resource.firstSeenAt,
        observationEndedAt: resource.observationEndedAt,
        details: resource.details,
      };
      if (resource.sessionIds.length > 0) {
        activeByKind[resource.kind] = (activeByKind[resource.kind] ?? 0) + 1;
        activeResources.push(serialized);
      } else if (resource.resourceRef.deref()) {
        resourcesWithoutActiveSessionByKind[resource.kind] = (resourcesWithoutActiveSessionByKind[resource.kind] ?? 0) + 1;
        resourcesWithoutActiveSession.push(serialized);
      }
    }
    const failedAssets = this.events.filter((event) => event.event === "asset-failed").slice(-MAX_FAILED_ASSETS);
    const pendingWorkerJobs = Array.from(this.activeWorkers.values())
      .filter((worker) => worker.pendingJobs !== null && worker.pendingJobs > 0)
      .reduce((sum, worker) => sum + (worker.pendingJobs ?? 0), 0);
    const pendingDecoderPools = Array.from(this.workerPools.values()).filter(
      (pool) => typeof pool.details.pendingDecodes === "number" && pool.details.pendingDecodes > 0
    );
    return {
      schemaVersion: 1,
      generatedAt: new Date().toISOString(),
      startedAt: this.startedIso,
      counters: { ...this.eventTotals },
      activeDriveRendererCount: Array.from(this.sessions.values()).filter((session) => session.rendererActive).length,
      sessions: Array.from(this.sessions.values()),
      checkpoints: this.checkpoints,
      activeResourcesByKind: activeByKind,
      activeResources,
      resourcesWithoutActiveSessionByKind,
      resourcesWithoutActiveSession,
      activeWorkers: Array.from(this.activeWorkers.values()),
      workerPools: Array.from(this.workerPools.values()),
      activeBlobUrls: Array.from(this.activeBlobUrls.values()),
      pendingTrackLoads: Array.from(this.pendingTracks.values()),
      pendingAssetRequests: Array.from(this.pendingAssets.values()),
      pendingOperations: {
        trackLoads: this.pendingTracks.size,
        assetRequests: this.pendingAssets.size,
        workerJobs: pendingWorkerJobs,
        decoderPools: pendingDecoderPools,
      },
      failedAssetLoads: failedAssets,
      events: this.events,
      measurementNotes: [
        "renderer.info.memory values are Three.js object counts, not physical GPU bytes.",
        "render.calls and render.triangles are renderer counters at checkpoint time, not physical GPU allocation.",
        "Scene graph resources are first-seen when scanned; short-lived resources between checkpoints may be absent.",
        "Worker pending-job counts are exact only for pools that explicitly report them.",
      ],
    };
  }

  installBrowserHooks(): void {
    if (this.hooksInstalled || typeof window === "undefined") return;
    this.hooksInstalled = true;
    const host = window as AuditWindow;
    host.__lcResourceAudit = {
      checkpoint: (label = "manual") => this.checkpointAll(label),
      report: () => JSON.stringify(this.report(), null, 2),
      download: () => {
        const blob = new Blob([JSON.stringify(this.report(), null, 2)], { type: "application/json" });
        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `resource-lifecycle-${new Date().toISOString().replace(/[:.]/g, "-")}.json`;
        anchor.click();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      },
    } satisfies ResourceAuditApi;

    if (typeof URL.createObjectURL === "function" && typeof URL.revokeObjectURL === "function") {
      const nativeCreate = URL.createObjectURL.bind(URL);
      const nativeRevoke = URL.revokeObjectURL.bind(URL);
      URL.createObjectURL = ((object: Blob | MediaSource) => {
        const url = nativeCreate(object);
        this.blobCreated(url);
        return url;
      }) as typeof URL.createObjectURL;
      URL.revokeObjectURL = ((url: string) => {
        this.blobRevoked(url);
        nativeRevoke(url);
      }) as typeof URL.revokeObjectURL;
    }

    if (typeof window.Worker === "function") {
      const NativeWorker = window.Worker;
      const store = this;
      const WrappedWorker = new Proxy(NativeWorker, {
        construct(target, args, newTarget) {
          try {
            const worker = Reflect.construct(target, args, newTarget) as Worker;
            store.workerCreated(worker, String(args[0] ?? "unknown-worker"));
            return worker;
          } catch (error) {
            store.workerPool("worker-creation-failed", String(args[0] ?? "unknown-worker"), {
              message: error instanceof Error ? error.message : String(error),
            });
            throw error;
          }
        },
      });
      const nativeTerminate = NativeWorker.prototype.terminate;
      NativeWorker.prototype.terminate = function (this: Worker): void {
        store.workerTerminated(this);
        nativeTerminate.call(this);
      };
      window.Worker = WrappedWorker;
    }

    const params = new URLSearchParams(window.location.search);
    const configured = Number(params.get("resourceAuditIntervalMs"));
    const intervalMs = Number.isFinite(configured) && configured > 0 ? Math.min(60_000, Math.max(1_000, configured)) : 10_000;
    window.setInterval(() => this.checkpointAll("interval"), intervalMs);
    this.emit("diagnostics-enabled", { details: { intervalMs } });
  }

}

export class ResourceLifecycleSession {
  private renderer: THREE.WebGLRenderer | null = null;
  private scene: THREE.Scene | null = null;
  private targetProvider: (() => readonly TargetDescriptor[]) | null = null;
  private finished = false;

  constructor(private readonly store: ResourceLifecycleAuditStore, readonly sessionId: string) {}

  attachRenderer(renderer: THREE.WebGLRenderer, scene: THREE.Scene): void {
    this.renderer = renderer;
    this.scene = scene;
    const canvas = renderer.domElement;
    this.store.rendererCreated(this.sessionId, renderer, canvas, renderer.getContext());
    this.store.setSnapshotProvider(this.sessionId, () => this.snapshot());
  }

  rendererCreationFailed(error: unknown): void {
    this.store.rendererCreationFailed(this.sessionId, error);
  }

  setTargetProvider(provider: () => readonly TargetDescriptor[]): void {
    this.targetProvider = provider;
  }

  observeResource(resource: object, kind: ResourceKind, owner: string): void {
    this.store.observeResource(this.sessionId, resource, kind, owner);
  }

  disposeResource(resource: object, reason = "explicit-dispose"): void {
    this.store.disposeResource(resource, reason);
  }

  contextEvent(state: "lost" | "restored"): void {
    this.store.contextEvent(this.sessionId, state);
  }

  event(event: string, details?: Record<string, unknown>): void {
    this.store.recordEvent(event, this.sessionId, details);
  }

  trackEvent(
    event: "started" | "completed" | "failed" | "invalidated" | "late-result-disposed" | "scenery-attached" | "scenery-disposed",
    generation: number,
    url?: string,
    details?: Record<string, unknown>
  ): void {
    this.store.recordTrackEvent(this.sessionId, event, generation, url, details);
  }

  checkpoint(label = "manual"): void {
    this.store.checkpointAll(label);
  }

  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.store.finishSession(this.sessionId);
    this.renderer = null;
    this.scene = null;
    this.targetProvider = null;
  }

  rendererDisposed(): void {
    this.store.rendererDisposed(this.sessionId);
  }

  private snapshot(): SessionSnapshot {
    const renderer = this.renderer;
    const scene = this.scene;
    if (!renderer || !scene) {
      return {
        sessionId: this.sessionId,
        renderer: null,
        activeResources: {},
        renderTargets: [],
        shadowMap: null,
        composer: { input: null, output: null },
      };
    }
    this.store.observeTree(this.sessionId, scene);
    const targets = this.targetProvider?.() ?? [];
    for (const item of targets) {
      if (!item.target) continue;
      this.store.observeResource(this.sessionId, item.target, item.kind ?? "render-target", item.owner);
      const texture = (item.target as { texture?: object }).texture as (object & { isTexture?: boolean }) | undefined;
      if (texture?.isTexture) this.store.observeResource(this.sessionId, texture, "texture", `${item.owner}-texture`);
    }
    const info = renderer.info;
    const memory = info.memory;
    const rendererSnapshot = {
      geometries: memory.geometries,
      textures: memory.textures,
      calls: info.render.calls,
      triangles: info.render.triangles,
      canvasWidth: renderer.domElement.width,
      canvasHeight: renderer.domElement.height,
    };
    const activeResources: Record<string, number> = {};
    const renderTargets: SessionSnapshot["renderTargets"] = [];
    for (const resource of this.store.sessionResources(this.sessionId)) {
      activeResources[resource.kind] = (activeResources[resource.kind] ?? 0) + 1;
      if (resource.kind !== "render-target") continue;
      renderTargets.push({
        id: resource.id,
        owner: resource.owners.join(","),
        width: Number(resource.details.width) || 0,
        height: Number(resource.details.height) || 0,
        samples: Number(resource.details.samples) || 0,
      });
    }
    const shadowDescriptor = targets.find((item) => item.owner === "sun-shadow");
    const shadow = shadowDescriptor?.target as
      | { width?: number; height?: number }
      | null
      | undefined;
    const composerInput = targets.find((item) => item.owner === "composer-input")?.target;
    const composerOutput = targets.find((item) => item.owner === "composer-output")?.target;
    return {
      sessionId: this.sessionId,
      renderer: rendererSnapshot,
      activeResources,
      renderTargets,
      shadowMap: shadowDescriptor
        ? {
            width: Number(shadow?.width ?? shadowDescriptor.width) || 0,
            height: Number(shadow?.height ?? shadowDescriptor.height) || 0,
          }
        : null,
      composer: { input: formatTarget(composerInput ?? null), output: formatTarget(composerOutput ?? null) },
    };
  }
}

const globalStore = (): ResourceLifecycleAuditStore => {
  const host = window as AuditWindow;
  let store = host.__lcResourceLifecycleStore;
  if (!store) {
    store = new ResourceLifecycleAuditStore();
    host.__lcResourceLifecycleStore = store;
  }
  return store;
};

export function startResourceLifecycleSession(trackId: string): ResourceLifecycleSession | null {
  if (typeof window === "undefined" || new URLSearchParams(window.location.search).get("resourceAudit") !== "1") return null;
  const store = globalStore();
  store.installBrowserHooks();
  const sessionId = store.createSession(trackId);
  return new ResourceLifecycleSession(store, sessionId);
}

export function recordResourceLifecycleEvent(event: string, sessionId?: string, details?: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.recordEvent(event, sessionId, details);
}

export function recordResourceLifecycleTrackEvent(
  sessionId: string | undefined,
  event: "started" | "completed" | "failed" | "invalidated" | "late-result-disposed" | "scenery-attached" | "scenery-disposed",
  generation: number,
  url?: string,
  details?: Record<string, unknown>
): void {
  if (!sessionId || typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.recordTrackEvent(sessionId, event, generation, url, details);
}

export function observeLifecycleResource(resource: object | null | undefined, kind: ResourceKind, owner: string): void {
  if (!resource || typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.observeResource(store.currentSessionIdForDiagnostics(), resource, kind, owner);
}

export function observeLifecycleTree(sessionId: string | undefined, root: THREE.Object3D): void {
  if (!sessionId || typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.observeTree(sessionId, root);
}

export function disposeLifecycleResource(resource: object | null | undefined, owner: string): void {
  if (!resource || typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.disposeResource(resource, `explicit-dispose:${owner}`);
}

export function recordLifecycleAssetRequest(state: "started" | "completed" | "failed", url: string): void {
  if (typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.recordAssetRequest(state, url);
}

export function recordLifecycleWorkerPending(worker: Worker, pendingJobs: number): void {
  if (typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.workerPendingJobs(worker, pendingJobs);
}

export function recordLifecycleWorkerPool(event: string, owner: string, details: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  const store = (window as AuditWindow).__lcResourceLifecycleStore;
  store?.workerPool(event, owner, details);
}

if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("resourceAudit") === "1") {
  const store = globalStore();
  store.installBrowserHooks();
}
