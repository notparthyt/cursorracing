import * as THREE from "three";
import type { EffectComposer, Pass } from "postprocessing";

type RenderCounts = {
  calls: number;
  triangles: number;
  points: number;
  lines: number;
};

export type RenderCategory =
  | "player-car"
  | "opponent-cars"
  | "track-surface"
  | "kerbs"
  | "barriers"
  | "grandstands"
  | "environment"
  | "trees"
  | "lighting"
  | "hud-minimap";

export interface RenderPassFrame {
  name: string;
  camera: string;
  target: string;
  width: number;
  height: number;
  samples: number;
  calls: number;
  triangles: number;
  points: number;
  lines: number;
  cpuSubmitMs: number;
  cpuPassMs: number;
  shadowCalls: number;
  shadowTriangles: number;
  shadowCpuSubmitMs: number;
  visibleObjects: number;
}

interface PassScope {
  name: string;
  startCounts: RenderCounts;
  nestedCounts: RenderCounts;
  gpuBucket: QueryBucket | null;
}

export interface RenderObjectContribution {
  id: string;
  name: string;
  category: RenderCategory;
  vehicleId?: string;
  modelId?: string;
  calls: number;
  triangles: number;
  shadowCalls: number;
  shadowTriangles: number;
  shadowCpuMs: number;
  passes: string[];
}

export interface RenderCategoryInventory {
  objects: number;
  meshes: number;
  visibleMeshes: number;
  visibleTriangles: number;
  lights: number;
  shadowCasters: number;
  transparentObjects: number;
  multiMaterialGroups: number;
}

export interface CameraVisibilityInventory {
  camera: string;
  visibleMeshes: number;
  outsideFrustum: number;
  frustumCulledDisabled: number;
  hiddenRenderables: number;
}

export interface RenderLodInventory {
  visibleMeshes: number;
  visibleTriangles: number;
}

export interface RenderSceneInventory {
  scannedAt: number;
  scanDurationMs: number;
  sceneObjects: number;
  cameras: number;
  renderedCameras: number;
  lights: number;
  meshes: number;
  instancedMeshes: number;
  batchedMeshes: number;
  geometries: number;
  materials: number;
  textures: number;
  visibleMeshes: number;
  visibleTriangles: number;
  shadowCasters: number;
  transparentObjects: number;
  multiMaterialGroups: number;
  hiddenRenderables: number;
  frustumCulledDisabled: number;
  outsideMainFrustum: number;
  invisibleShadowCasters: number;
  categories: Record<RenderCategory, RenderCategoryInventory>;
  cameraVisibility: Record<string, CameraVisibilityInventory>;
  activeLods: Record<string, RenderLodInventory>;
  vehicles: Record<string, RenderVehicleInventory>;
}

export interface RenderVehicleInventory {
  modelId: string;
  meshes: number;
  uniqueGeometries: number;
  uniqueMaterials: number;
  materialGroups: number;
  visibleMeshes: number;
  visibleTriangles: number;
  shadowCasters: number;
  transparentMeshes: number;
  skinnedMeshes: number;
  lodStats: {
    lod: 0 | 1;
    runtimeMeshes: number;
    eligibleMeshes: number;
    uniqueGeometries: number;
    jobsRequested: number;
    jobsSubmitted: number;
    jobsShared: number;
    jobsCompleted: number;
    jobsFailed: number;
    jobsSkipped: number;
    jobsPending: number;
    sourceTriangles: number;
    simplifiedTriangles: number;
    actualReductionPercent: number | null;
    simplifiedMeshes: number;
    activeTriangles: number;
    meshesUsingOriginalGeometry: number;
    skippedMeshes: number;
    meshSkipReasons: Record<string, number>;
    skippedUniqueGeometries: Record<string, number>;
    jobSkipReasons: Record<string, number>;
    jobFailureReasons: Record<string, number>;
  } | null;
}

export interface GpuPassTiming {
  name: string;
  averageMs: number | null;
  samples: number;
  pending: number;
  disjoint: number;
}

export interface GpuTimingSummary {
  supported: boolean;
  extension: string | null;
  pending: number;
  discardedDisjoint: number;
  skippedPendingLimit: number;
  passes: GpuPassTiming[];
}

export interface RenderFrameAttribution {
  passes: RenderPassFrame[];
  objects: RenderObjectContribution[];
  scene: RenderSceneInventory | null;
}

interface MutablePass extends RenderPassFrame {
  objectIds: Set<string>;
}

interface MutableObject extends RenderObjectContribution {
  passNames: Set<string>;
}

interface QueryBucket {
  totalMs: number;
  samples: number;
  pending: number;
  disjoint: number;
}

interface PendingQuery {
  query: WebGLQuery;
  bucket: QueryBucket;
}

interface DisjointTimerQueryWebGL2 {
  TIME_ELAPSED_EXT: number;
  GPU_DISJOINT_EXT: number;
}

interface ObjectHookState {
  originalBeforeRender: THREE.Object3D["onBeforeRender"];
  originalAfterRender: THREE.Object3D["onAfterRender"];
  originalBeforeShadow: THREE.Object3D["onBeforeShadow"];
  originalAfterShadow: THREE.Object3D["onAfterShadow"];
  wrappedBeforeRender: THREE.Object3D["onBeforeRender"];
  wrappedAfterRender: THREE.Object3D["onAfterRender"];
  wrappedBeforeShadow: THREE.Object3D["onBeforeShadow"];
  wrappedAfterShadow: THREE.Object3D["onAfterShadow"];
  renderStart: RenderCounts | null;
  shadowStart: RenderCounts | null;
  shadowStartedAt: number | null;
}

const SCENE_SCAN_INTERVAL_MS = 5000;
const MAX_PENDING_GPU_QUERIES = 48;

const renderables = (object: THREE.Object3D): object is THREE.Mesh =>
  Boolean((object as THREE.Mesh).isMesh);

function isLineOrPoints(object: THREE.Object3D): boolean {
  const value = object as THREE.Object3D & { isLine?: boolean; isPoints?: boolean };
  return Boolean(value.isLine || value.isPoints);
}

function readCounts(renderer: THREE.WebGLRenderer): RenderCounts {
  const { calls, triangles, points, lines } = renderer.info.render;
  return { calls, triangles, points, lines };
}

function delta(after: RenderCounts, before: RenderCounts): RenderCounts {
  return {
    calls: after.calls - before.calls,
    triangles: after.triangles - before.triangles,
    points: after.points - before.points,
    lines: after.lines - before.lines,
  };
}

function addCounts(target: RenderCounts, counts: RenderCounts): void {
  target.calls += counts.calls;
  target.triangles += counts.triangles;
  target.points += counts.points;
  target.lines += counts.lines;
}

function subtractCounts(counts: RenderCounts, alreadyAttributed: RenderCounts): RenderCounts {
  return {
    calls: counts.calls - alreadyAttributed.calls,
    triangles: counts.triangles - alreadyAttributed.triangles,
    points: counts.points - alreadyAttributed.points,
    lines: counts.lines - alreadyAttributed.lines,
  };
}

function visibleInTree(object: THREE.Object3D): boolean {
  for (let parent: THREE.Object3D | null = object; parent; parent = parent.parent) {
    if (!parent.visible) return false;
  }
  return true;
}

function materialsOf(object: THREE.Mesh): THREE.Material[] {
  return Array.isArray(object.material) ? object.material : [object.material];
}

function geometryTriangles(geometry: THREE.BufferGeometry, materials: readonly THREE.Material[]): number {
  const position = geometry.getAttribute("position");
  const elementCount = geometry.index?.count ?? position?.count ?? 0;
  const start = Math.max(0, geometry.drawRange.start);
  const end = Math.min(elementCount, start + geometry.drawRange.count);
  if (end <= start) return 0;

  const groups = geometry.groups;
  if (!groups.length) return Math.floor((end - start) / 3);

  let elements = 0;
  for (const group of groups) {
    const material = materials[group.materialIndex ?? 0];
    if (material && !material.visible) continue;
    const groupStart = Math.max(start, group.start);
    const groupEnd = Math.min(end, group.start + group.count);
    if (groupEnd > groupStart) elements += groupEnd - groupStart;
  }
  return Math.floor(elements / 3);
}

function collectTextures(value: unknown, textures: Set<THREE.Texture>, seen: Set<object>, depth = 0): void {
  if (value === null || typeof value !== "object") return;
  const candidate = value as { isTexture?: boolean };
  if (candidate.isTexture) {
    textures.add(value as THREE.Texture);
    return;
  }
  if (depth >= 2 || seen.has(value)) return;
  seen.add(value);
  const children = Array.isArray(value) ? value : Object.values(value);
  for (const child of children) collectTextures(child, textures, seen, depth + 1);
}

function categoryOf(object: THREE.Object3D): RenderCategory {
  const names: string[] = [];
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    const tag = (node.userData as Record<string, unknown>).renderCategory;
    if (typeof tag === "string" && isRenderCategory(tag)) return tag;
    if (node.name) names.push(node.name.toLowerCase());
  }
  if (renderables(object)) {
    for (const material of materialsOf(object)) if (material.name) names.push(material.name.toLowerCase());
  }
  const value = names.join(" ");
  if (/player[-_ ]?car|playervehicle/.test(value)) return "player-car";
  if (/opponent[-_ ]?car|ai[-_ ]?car/.test(value)) return "opponent-cars";
  if (/kerb|curb|rumble/.test(value)) return "kerbs";
  if (/barrier|armco|guardrail|fence|wall/.test(value)) return "barriers";
  if (/grandstand|tribune|stands/.test(value)) return "grandstands";
  if (/tree|foliage|bush|shrub/.test(value)) return "trees";
  if (/cockpit|dashboard|mfd|display|screen|minimap|hud/.test(value)) return "hud-minimap";
  if (/asph|asphalt|road|track.?surface|racing.?surface/.test(value)) return "track-surface";
  if (object instanceof THREE.Light || /light|lamp|lighting/.test(value)) return "lighting";
  return "environment";
}

function renderLodOf(object: THREE.Object3D): string | null {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    const lod = (node.userData as Record<string, unknown>).renderLod;
    if (typeof lod === "string" || typeof lod === "number") return `opponent-lod-${lod}`;
  }
  return null;
}

function vehicleOwnerOf(object: THREE.Object3D): THREE.Object3D | null {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (typeof node.userData.renderVehicleId === "string") return node;
  }
  return null;
}

function cameraIdentity(camera: THREE.Camera): string {
  return `${camera.name || camera.type}#${camera.uuid.slice(0, 8)}`;
}

function isRenderCategory(value: string): value is RenderCategory {
  return (
    value === "player-car" ||
    value === "opponent-cars" ||
    value === "track-surface" ||
    value === "kerbs" ||
    value === "barriers" ||
    value === "grandstands" ||
    value === "environment" ||
    value === "trees" ||
    value === "lighting" ||
    value === "hud-minimap"
  );
}

function emptyCategoryInventory(): Record<RenderCategory, RenderCategoryInventory> {
  const empty = (): RenderCategoryInventory => ({
    objects: 0,
    meshes: 0,
    visibleMeshes: 0,
    visibleTriangles: 0,
    lights: 0,
    shadowCasters: 0,
    transparentObjects: 0,
    multiMaterialGroups: 0,
  });
  return {
    "player-car": empty(),
    "opponent-cars": empty(),
    "track-surface": empty(),
    kerbs: empty(),
    barriers: empty(),
    grandstands: empty(),
    environment: empty(),
    trees: empty(),
    lighting: empty(),
    "hud-minimap": empty(),
  };
}

function emptyPass(name: string): MutablePass {
  return {
    name,
    camera: "unknown",
    target: "screen",
    width: 0,
    height: 0,
    samples: 0,
    calls: 0,
    triangles: 0,
    points: 0,
    lines: 0,
    cpuSubmitMs: 0,
    cpuPassMs: 0,
    shadowCalls: 0,
    shadowTriangles: 0,
    shadowCpuSubmitMs: 0,
    visibleObjects: 0,
    objectIds: new Set(),
  };
}

export class RenderDiagnostics {
  private readonly originalRender: THREE.WebGLRenderer["render"];
  private readonly wrappedRender: THREE.WebGLRenderer["render"];
  private readonly objectHooks = new Map<THREE.Object3D, ObjectHookState>();
  private readonly componentPaths = new WeakMap<THREE.Object3D, string>();
  private readonly seenCameras = new Map<string, THREE.Camera>();
  private readonly wrappedPasses = new Map<Pass, { original: Pass["render"]; wrapped: Pass["render"] }>();
  private readonly framePasses = new Map<string, MutablePass>();
  private readonly frameObjects = new Map<string, MutableObject>();
  private readonly passScopes: PassScope[] = [];
  private readonly gpuBuckets = new Map<string, QueryBucket>();
  private readonly pendingQueries: PendingQuery[] = [];
  private readonly gl: WebGL2RenderingContext;
  private readonly gpuExtension: DisjointTimerQueryWebGL2 | null;
  private activePass: string | null = null;
  private passContext: string | null = null;
  private lastCamera: THREE.Camera | null = null;
  private lastSceneScanMs = -Infinity;
  private sceneInventory: RenderSceneInventory | null = null;
  private disposed = false;
  private discardedDisjoint = 0;
  private skippedPendingLimit = 0;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private readonly mainCamera: THREE.Camera
  ) {
    this.gl = renderer.getContext() as WebGL2RenderingContext;
    this.gpuExtension = renderer.capabilities.isWebGL2
      ? (this.gl.getExtension("EXT_disjoint_timer_query_webgl2") as DisjointTimerQueryWebGL2 | null)
      : null;
    this.seenCameras.set(mainCamera.uuid, mainCamera);
    this.originalRender = renderer.render;
    this.wrappedRender = (renderScene, camera) => this.render(renderScene, camera);
    renderer.render = this.wrappedRender;
    this.scanScene(performance.now());
  }

  beginFrame(nowMs: number): void {
    this.framePasses.clear();
    this.frameObjects.clear();
    this.activePass = null;
    this.pollGpuQueries();
    if (nowMs - this.lastSceneScanMs >= SCENE_SCAN_INTERVAL_MS) this.scanScene(nowMs);
  }

  finishFrame(): RenderFrameAttribution {
    const passes = Array.from(this.framePasses.values(), ({ objectIds, ...pass }) => ({
      ...pass,
      visibleObjects: objectIds.size,
    }));
    const objects = Array.from(this.frameObjects.values(), ({ passNames, ...object }) => ({
      ...object,
      passes: Array.from(passNames),
    }));
    return { passes, objects, scene: this.sceneInventory };
  }

  withPass<T>(
    name: string,
    render: () => T,
    outputTarget?: THREE.WebGLRenderTarget | null,
    timeGpuScope = false
  ): T {
    const previous = this.passContext;
    const scope: PassScope = {
      name,
      startCounts: readCounts(this.renderer),
      nestedCounts: { calls: 0, triangles: 0, points: 0, lines: 0 },
      gpuBucket: null,
    };
    const pass = this.getPass(name);
    pass.samples++;
    if (outputTarget !== undefined) {
      pass.target = outputTarget
        ? outputTarget.texture.name || outputTarget.constructor.name
        : "screen";
      pass.width = outputTarget?.width ?? this.gl.drawingBufferWidth;
      pass.height = outputTarget?.height ?? this.gl.drawingBufferHeight;
    }
    if (this.lastCamera) pass.camera = `${cameraIdentity(this.lastCamera)} (post-process source)`;
    this.passContext = name;
    this.passScopes.push(scope);
    const started = performance.now();
    if (timeGpuScope) scope.gpuBucket = this.beginGpuQueryIfAvailable(name);
    try {
      return render();
    } finally {
      if (scope.gpuBucket) this.endGpuQuery(scope.gpuBucket);
      const scopeCounts = delta(readCounts(this.renderer), scope.startCounts);
      const unattributed = subtractCounts(scopeCounts, scope.nestedCounts);
      pass.cpuPassMs += performance.now() - started;
      pass.calls += unattributed.calls;
      pass.triangles += unattributed.triangles;
      pass.points += unattributed.points;
      pass.lines += unattributed.lines;
      this.passScopes.pop();
      const parentScope = this.passScopes[this.passScopes.length - 1];
      if (parentScope) addCounts(parentScope.nestedCounts, scopeCounts);
      this.passContext = previous;
    }
  }

  instrumentComposer(composer: EffectComposer): void {
    for (const pass of composer.passes) {
      if (this.wrappedPasses.has(pass)) continue;
      const originalRender = pass.render;
      const monitor = this;
      const wrapped = function (this: Pass, renderer: THREE.WebGLRenderer, inputBuffer: THREE.WebGLRenderTarget | null, outputBuffer: THREE.WebGLRenderTarget | null, deltaTime?: number, stencilTest?: boolean) {
        return this.name
          ? monitor.withPass(
              this.name,
              () => originalRender.call(this, renderer, inputBuffer, outputBuffer, deltaTime, stencilTest),
              outputBuffer,
              true
            )
          : originalRender.call(this, renderer, inputBuffer, outputBuffer, deltaTime, stencilTest);
      };
      pass.render = wrapped;
      this.wrappedPasses.set(pass, { original: originalRender, wrapped });
    }
  }

  gpuSummary(): GpuTimingSummary {
    const supported = this.gpuExtension !== null;
    const passes = Array.from(this.gpuBuckets.entries(), ([name, bucket]) => ({
      name,
      averageMs: bucket.samples ? bucket.totalMs / bucket.samples : null,
      samples: bucket.samples,
      pending: bucket.pending,
      disjoint: bucket.disjoint,
    }));
    return {
      supported,
      extension: supported ? "EXT_disjoint_timer_query_webgl2" : null,
      pending: this.pendingQueries.length,
      discardedDisjoint: this.discardedDisjoint,
      skippedPendingLimit: this.skippedPendingLimit,
      passes,
    };
  }

  dispose(): void {
    this.disposed = true;
    if (this.renderer.render === this.wrappedRender) this.renderer.render = this.originalRender;
    for (const [pass, hooks] of this.wrappedPasses) {
      if (pass.render === hooks.wrapped) pass.render = hooks.original;
    }
    this.wrappedPasses.clear();
    if (!this.gl.isContextLost()) {
      for (const pending of this.pendingQueries) this.gl.deleteQuery(pending.query);
    }
    this.pendingQueries.length = 0;
    for (const [object, hooks] of this.objectHooks) {
      if (object.onBeforeRender === hooks.wrappedBeforeRender) object.onBeforeRender = hooks.originalBeforeRender;
      if (object.onAfterRender === hooks.wrappedAfterRender) object.onAfterRender = hooks.originalAfterRender;
      if (object.onBeforeShadow === hooks.wrappedBeforeShadow) object.onBeforeShadow = hooks.originalBeforeShadow;
      if (object.onAfterShadow === hooks.wrappedAfterShadow) object.onAfterShadow = hooks.originalAfterShadow;
    }
    this.objectHooks.clear();
  }

  private render(scene: THREE.Object3D, camera: THREE.Camera): void {
    if (this.disposed) return this.originalRender.call(this.renderer, scene, camera);
    const name = this.passContext ?? this.inferPassName(scene, camera);
    const pass = this.getPass(name);
    this.seenCameras.set(camera.uuid, camera);
    this.lastCamera = camera;
    const target = this.renderer.getRenderTarget();
    pass.camera = cameraIdentity(camera);
    pass.target = target?.texture.name || (target ? target.constructor.name : "screen");
    pass.width = target?.width ?? this.gl.drawingBufferWidth;
    pass.height = target?.height ?? this.gl.drawingBufferHeight;
    if (!this.passScopes.length) pass.samples++;

    const before = readCounts(this.renderer);
    const started = performance.now();
    const previousPass = this.activePass;
    this.activePass = name;
    const activeScope = this.passScopes[this.passScopes.length - 1];
    const gpuBucket = activeScope?.gpuBucket ? null : this.beginGpuQueryIfAvailable(name);
    try {
      this.originalRender.call(this.renderer, scene, camera);
    } finally {
      if (gpuBucket) this.endGpuQuery(gpuBucket);
      const elapsed = performance.now() - started;
      const submitted = delta(readCounts(this.renderer), before);
      pass.cpuSubmitMs += elapsed;
      pass.calls += submitted.calls;
      pass.triangles += submitted.triangles;
      pass.points += submitted.points;
      pass.lines += submitted.lines;
      const scope = this.passScopes[this.passScopes.length - 1];
      if (scope) addCounts(scope.nestedCounts, submitted);
      this.activePass = previousPass;
    }
  }

  private inferPassName(scene: THREE.Object3D, camera: THREE.Camera): string {
    if (scene === this.scene && camera === this.mainCamera) return "main-scene";
    return cameraIdentity(camera);
  }

  private getPass(name: string): MutablePass {
    let pass = this.framePasses.get(name);
    if (!pass) {
      pass = emptyPass(name);
      this.framePasses.set(name, pass);
    }
    return pass;
  }

  private beginGpuQuery(name: string): QueryBucket | null {
    const extension = this.gpuExtension;
    if (!extension || this.gl.isContextLost()) return null;
    let bucket = this.gpuBuckets.get(name);
    if (!bucket) {
      bucket = { totalMs: 0, samples: 0, pending: 0, disjoint: 0 };
      this.gpuBuckets.set(name, bucket);
    }
    const query = this.gl.createQuery();
    if (!query) return null;
    this.gl.beginQuery(extension.TIME_ELAPSED_EXT, query);
    bucket.pending++;
    this.activeQuery = { query, bucket };
    return bucket;
  }

  private beginGpuQueryIfAvailable(name: string): QueryBucket | null {
    if (!this.gpuExtension || this.activeQuery) return null;
    if (this.pendingQueries.length >= MAX_PENDING_GPU_QUERIES) {
      this.skippedPendingLimit++;
      return null;
    }
    return this.beginGpuQuery(name);
  }

  private activeQuery: PendingQuery | null = null;

  private endGpuQuery(bucket: QueryBucket): void {
    const extension = this.gpuExtension;
    const active = this.activeQuery;
    if (!extension || !active || active.bucket !== bucket || this.gl.isContextLost()) {
      if (this.gl.isContextLost()) bucket.pending = Math.max(0, bucket.pending - 1);
      this.activeQuery = null;
      return;
    }
    this.gl.endQuery(extension.TIME_ELAPSED_EXT);
    this.pendingQueries.push(active);
    this.activeQuery = null;
  }

  private pollGpuQueries(): void {
    const extension = this.gpuExtension;
    if (!extension || this.gl.isContextLost() || !this.pendingQueries.length) return;
    const disjoint = Boolean(this.gl.getParameter(extension.GPU_DISJOINT_EXT));
    for (let index = this.pendingQueries.length - 1; index >= 0; index--) {
      const pending = this.pendingQueries[index];
      if (disjoint) {
        pending.bucket.pending--;
        pending.bucket.disjoint++;
        this.discardedDisjoint++;
        this.gl.deleteQuery(pending.query);
        this.pendingQueries.splice(index, 1);
        continue;
      }
      if (!this.gl.getQueryParameter(pending.query, this.gl.QUERY_RESULT_AVAILABLE)) continue;
      const nanoseconds = Number(this.gl.getQueryParameter(pending.query, this.gl.QUERY_RESULT));
      pending.bucket.pending--;
      if (Number.isFinite(nanoseconds) && nanoseconds >= 0) {
        pending.bucket.totalMs += nanoseconds / 1_000_000;
        pending.bucket.samples++;
      }
      this.gl.deleteQuery(pending.query);
      this.pendingQueries.splice(index, 1);
    }
  }

  private scanScene(nowMs: number): void {
    const scanStartedMs = performance.now();
    this.lastSceneScanMs = nowMs;
    this.scene.updateMatrixWorld(true);
    this.mainCamera.updateMatrixWorld(true);
    const viewProjection = new THREE.Matrix4().multiplyMatrices(
      this.mainCamera.projectionMatrix,
      this.mainCamera.matrixWorldInverse
    );
    const frustum = new THREE.Frustum().setFromProjectionMatrix(viewProjection);
    const geometries = new Set<THREE.BufferGeometry>();
    const materials = new Set<THREE.Material>();
    const textures = new Set<THREE.Texture>();
    const categories = emptyCategoryInventory();
    const sceneStats: RenderSceneInventory = {
      scannedAt: nowMs,
      scanDurationMs: 0,
      sceneObjects: 0,
      cameras: 0,
      renderedCameras: this.seenCameras.size,
      lights: 0,
      meshes: 0,
      instancedMeshes: 0,
      batchedMeshes: 0,
      geometries: 0,
      materials: 0,
      textures: 0,
      visibleMeshes: 0,
      visibleTriangles: 0,
      shadowCasters: 0,
      transparentObjects: 0,
      multiMaterialGroups: 0,
      hiddenRenderables: 0,
      frustumCulledDisabled: 0,
      outsideMainFrustum: 0,
      invisibleShadowCasters: 0,
      categories,
      cameraVisibility: {},
      activeLods: {},
      vehicles: {},
    };
    const vehicleSets = new Map<string, {
      geometries: Set<THREE.BufferGeometry>;
      materials: Set<THREE.Material>;
    }>();

    this.scene.traverse((object) => {
      sceneStats.sceneObjects++;
      const category = categoryOf(object);
      const categoryStats = categories[category];
      categoryStats.objects++;
      if (object instanceof THREE.Camera) sceneStats.cameras++;
      if (object instanceof THREE.Light) {
        sceneStats.lights++;
        categoryStats.lights++;
      }
      if (!renderables(object) && !isLineOrPoints(object)) return;
      this.installObjectHooks(object);

      const mesh = object as THREE.Mesh;
      const geometry = mesh.geometry;
      geometries.add(geometry);
      const owner = vehicleOwnerOf(object);
      let vehicleStats: RenderVehicleInventory | undefined;
      if (owner) {
        const vehicleId = String(owner.userData.renderVehicleId);
        vehicleStats = sceneStats.vehicles[vehicleId];
        if (!vehicleStats) {
          vehicleStats = sceneStats.vehicles[vehicleId] = {
            modelId: String(owner.userData.renderModelId ?? "unknown"),
            meshes: 0,
            uniqueGeometries: 0,
            uniqueMaterials: 0,
            materialGroups: 0,
            visibleMeshes: 0,
            visibleTriangles: 0,
            shadowCasters: 0,
            transparentMeshes: 0,
            skinnedMeshes: 0,
            lodStats: null,
          };
          vehicleSets.set(vehicleId, { geometries: new Set(), materials: new Set() });
        }
        const sets = vehicleSets.get(vehicleId)!;
        if (geometry) sets.geometries.add(geometry);
        for (const material of materialsOf(mesh)) sets.materials.add(material);
        for (let node: THREE.Object3D | null = object; node && node !== owner.parent; node = node.parent) {
          const lod = (node.userData as Record<string, unknown>).renderLodStats as
            | RenderVehicleInventory["lodStats"]
            | undefined;
          if (lod) {
            vehicleStats.lodStats = { ...lod };
            break;
          }
        }
      }
      const instance = object as THREE.InstancedMesh;
      const batched = object as THREE.BatchedMesh;
      const isInstanced = Boolean(instance.isInstancedMesh);
      const isBatched = Boolean(batched.isBatchedMesh);
      if (mesh.isMesh) {
        sceneStats.meshes++;
        categoryStats.meshes++;
        if (vehicleStats) {
          vehicleStats.meshes++;
          vehicleStats.materialGroups += Math.max(1, geometry.groups.length);
          if ((mesh as THREE.SkinnedMesh).isSkinnedMesh) vehicleStats.skinnedMeshes++;
        }
        if (isInstanced) sceneStats.instancedMeshes++;
        if (isBatched) sceneStats.batchedMeshes++;
      }

      const objectMaterials = materialsOf(mesh);
      for (const material of objectMaterials) {
        materials.add(material);
        collectTextures(material, textures, new Set());
      }
      const transparent = objectMaterials.some((material) => material.transparent || material.opacity < 1);
      const multiGroups = geometry.groups.length > 1 || objectMaterials.length > 1;
      if (transparent) {
        sceneStats.transparentObjects++;
        categoryStats.transparentObjects++;
        if (mesh.isMesh && vehicleStats) vehicleStats.transparentMeshes++;
      }
      if (multiGroups) {
        sceneStats.multiMaterialGroups++;
        categoryStats.multiMaterialGroups++;
      }
      if (mesh.castShadow) {
        if (vehicleStats) vehicleStats.shadowCasters++;
        if (visibleInTree(object)) {
          sceneStats.shadowCasters++;
          categoryStats.shadowCasters++;
        } else {
          sceneStats.invisibleShadowCasters++;
        }
      }

      if (!visibleInTree(object) || objectMaterials.every((material) => !material.visible)) {
        sceneStats.hiddenRenderables++;
        return;
      }
      if (!this.mainCamera.layers.test(object.layers)) return;

      if (!object.frustumCulled) sceneStats.frustumCulledDisabled++;
      let outside = false;
      if (object.frustumCulled && !isInstanced && !isBatched && geometry.boundingSphere) {
        outside = !frustum.intersectsSphere(geometry.boundingSphere.clone().applyMatrix4(object.matrixWorld));
      }
      if (outside) {
        sceneStats.outsideMainFrustum++;
        return;
      }

      if (mesh.isMesh) {
        sceneStats.visibleMeshes++;
        categoryStats.visibleMeshes++;
        const instances = isInstanced ? instance.count : 1;
        const triangles = geometryTriangles(geometry, objectMaterials) * instances;
        sceneStats.visibleTriangles += triangles;
        categoryStats.visibleTriangles += triangles;
        if (vehicleStats) {
          vehicleStats.visibleMeshes++;
          vehicleStats.visibleTriangles += triangles;
        }
        const lod = renderLodOf(object);
        if (lod) {
          const stats = (sceneStats.activeLods[lod] ??= { visibleMeshes: 0, visibleTriangles: 0 });
          stats.visibleMeshes++;
          stats.visibleTriangles += triangles;
        }
      }
    });

    for (const [vehicleId, sets] of vehicleSets) {
      const stats = sceneStats.vehicles[vehicleId];
      stats.uniqueGeometries = sets.geometries.size;
      stats.uniqueMaterials = sets.materials.size;
    }

    for (const camera of this.seenCameras.values()) {
      sceneStats.cameraVisibility[cameraIdentity(camera)] = this.cameraVisibility(camera);
    }
    const mainVisibility = sceneStats.cameraVisibility[cameraIdentity(this.mainCamera)];
    if (mainVisibility) {
      sceneStats.outsideMainFrustum = mainVisibility.outsideFrustum;
      sceneStats.frustumCulledDisabled = mainVisibility.frustumCulledDisabled;
      sceneStats.hiddenRenderables = mainVisibility.hiddenRenderables;
    }
    sceneStats.geometries = geometries.size;
    sceneStats.materials = materials.size;
    sceneStats.textures = textures.size;
    sceneStats.scanDurationMs = performance.now() - scanStartedMs;
    this.sceneInventory = sceneStats;
  }

  private cameraVisibility(camera: THREE.Camera): CameraVisibilityInventory {
    camera.updateMatrixWorld(true);
    const matrix = new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const frustum = new THREE.Frustum().setFromProjectionMatrix(matrix);
    const stats: CameraVisibilityInventory = {
      camera: cameraIdentity(camera),
      visibleMeshes: 0,
      outsideFrustum: 0,
      frustumCulledDisabled: 0,
      hiddenRenderables: 0,
    };
    this.scene.traverse((object) => {
      if (!renderables(object)) return;
      const materials = materialsOf(object);
      if (!visibleInTree(object) || materials.every((material) => !material.visible)) {
        stats.hiddenRenderables++;
        return;
      }
      if (!camera.layers.test(object.layers)) return;
      if (!object.frustumCulled) {
        stats.frustumCulledDisabled++;
        stats.visibleMeshes++;
        return;
      }
      const instance = object as THREE.InstancedMesh;
      const batch = object as THREE.BatchedMesh;
      if (!instance.isInstancedMesh && !batch.isBatchedMesh && object.geometry.boundingSphere) {
        const sphere = object.geometry.boundingSphere.clone().applyMatrix4(object.matrixWorld);
        if (!frustum.intersectsSphere(sphere)) {
          stats.outsideFrustum++;
          return;
        }
      }
      stats.visibleMeshes++;
    });
    return stats;
  }

  private installObjectHooks(object: THREE.Object3D): void {
    if (this.objectHooks.has(object)) return;
    const hooks: ObjectHookState = {
      originalBeforeRender: object.onBeforeRender,
      originalAfterRender: object.onAfterRender,
      originalBeforeShadow: object.onBeforeShadow,
      originalAfterShadow: object.onAfterShadow,
      wrappedBeforeRender: () => {},
      wrappedAfterRender: () => {},
      wrappedBeforeShadow: () => {},
      wrappedAfterShadow: () => {},
      renderStart: null,
      shadowStart: null,
      shadowStartedAt: null,
    };
    hooks.wrappedBeforeRender = (renderer, scene, camera, geometry, material, group) => {
      hooks.originalBeforeRender?.call(object, renderer, scene, camera, geometry, material, group);
      hooks.renderStart = this.disposed ? null : readCounts(renderer);
    };
    hooks.wrappedAfterRender = (renderer, scene, camera, geometry, material, group) => {
      if (!this.disposed && hooks.renderStart) this.recordObjectRender(object, delta(readCounts(renderer), hooks.renderStart));
      hooks.renderStart = null;
      hooks.originalAfterRender?.call(object, renderer, scene, camera, geometry, material, group);
    };
    hooks.wrappedBeforeShadow = (renderer, scene, camera, shadowCamera, geometry, depthMaterial, group) => {
      hooks.shadowStartedAt = this.disposed ? null : performance.now();
      hooks.originalBeforeShadow?.call(object, renderer, scene, camera, shadowCamera, geometry, depthMaterial, group);
      hooks.shadowStart = this.disposed ? null : readCounts(renderer);
    };
    hooks.wrappedAfterShadow = (renderer, scene, camera, shadowCamera, geometry, depthMaterial, group) => {
      if (!this.disposed && hooks.shadowStart) {
        this.recordObjectShadow(
          object,
          delta(readCounts(renderer), hooks.shadowStart),
          hooks.shadowStartedAt === null ? 0 : performance.now() - hooks.shadowStartedAt
        );
      }
      hooks.shadowStart = null;
      hooks.shadowStartedAt = null;
      hooks.originalAfterShadow?.call(object, renderer, scene, camera, shadowCamera, geometry, depthMaterial, group);
    };
    object.onBeforeRender = hooks.wrappedBeforeRender;
    object.onAfterRender = hooks.wrappedAfterRender;
    object.onBeforeShadow = hooks.wrappedBeforeShadow;
    object.onAfterShadow = hooks.wrappedAfterShadow;
    this.objectHooks.set(object, hooks);
  }

  private recordObjectRender(object: THREE.Object3D, counts: RenderCounts): void {
    const passName = this.activePass ?? this.passContext ?? "unattributed";
    const stats = this.getObject(object);
    stats.calls += counts.calls;
    stats.triangles += counts.triangles;
    stats.passNames.add(passName);
    this.getPass(passName).objectIds.add(object.uuid);
  }

  private recordObjectShadow(object: THREE.Object3D, counts: RenderCounts, cpuMs: number): void {
    const passName = this.activePass ?? this.passContext ?? "unattributed";
    const stats = this.getObject(object);
    stats.shadowCalls += counts.calls;
    stats.shadowTriangles += counts.triangles;
    stats.shadowCpuMs += cpuMs;
    stats.passNames.add(`${passName}:shadow`);
    const pass = this.getPass(passName);
    pass.shadowCalls += counts.calls;
    pass.shadowTriangles += counts.triangles;
    pass.shadowCpuSubmitMs += cpuMs;
  }

  private getObject(object: THREE.Object3D): MutableObject {
    const owner = vehicleOwnerOf(object);
    let path = this.componentPaths.get(object);
    if (!path) {
      const segments: string[] = [];
      for (let node: THREE.Object3D | null = object; node && node !== owner; node = node.parent) {
        const index = node.parent ? node.parent.children.indexOf(node) : 0;
        segments.push(`${node.name || node.type}[${index}]`);
      }
      path = segments.reverse().join("/");
      this.componentPaths.set(object, path);
    }
    const vehicleId = owner ? String(owner.userData.renderVehicleId) : undefined;
    const id = vehicleId ? `${vehicleId}/${path}` : `scene/${path}`;
    let stats = this.frameObjects.get(id);
    if (!stats) {
      stats = {
        id,
        name: object.name || object.type,
        category: categoryOf(object),
        ...(vehicleId ? { vehicleId, modelId: String(owner?.userData.renderModelId ?? "unknown") } : {}),
        calls: 0,
        triangles: 0,
        shadowCalls: 0,
        shadowTriangles: 0,
        shadowCpuMs: 0,
        passes: [],
        passNames: new Set(),
      };
      this.frameObjects.set(id, stats);
    }
    return stats;
  }
}
