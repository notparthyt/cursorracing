"use client";

import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { useCallback, useEffect, useRef, useState } from "react";
import { withBasePath } from "@/lib/base-path";
import { createGltfLoader } from "@/lib/render/gltf-loader";
import { setActiveTrack, type RawTrackJson } from "@/lib/track-data";
import { trackColliders } from "@/lib/sim/track-colliders";

interface TrackChoice {
  id: string;
  name: string;
  dataUrl?: string;
  uploadedData?: TrackDocument;
  uploadedFileName?: string;
}

interface WallOpeningData {
  start: [number, number, number];
  end: [number, number, number];
  radius: number;
}

interface WallBarrierData {
  start: [number, number, number];
  end: [number, number, number];
  heightM: number;
  thicknessM: number;
}

interface FloorBarrierData {
  start: [number, number, number];
  end: [number, number, number];
  widthM: number;
  thicknessM: number;
}

interface PitLaneData {
  entryS: number;
  exitS: number;
  widthM: number;
  centerline: number[][];
  boxes?: { slot: number; position: number[] }[];
  wallOpenings?: WallOpeningData[];
  wallBarriers?: WallBarrierData[];
  floorBarriers?: FloorBarrierData[];
  removedModelBarriers?: string[];
}

interface TrackDocument {
  metadata: { mesh?: { url?: string; barrierMeshes?: string[] }; pitboxes?: number; [key: string]: unknown };
  pitLane?: PitLaneData;
  [key: string]: unknown;
}

interface PitLaneDraft {
  trackId: string;
  savedAt: number;
  data: TrackDocument;
}

type EditMode = "path" | "box" | "cut" | "barrier" | "floor";
type WorldPoint = [number, number, number];

const PIT_LANE_DRAFT_DB = "librecorsa-pit-lane-editor";
const PIT_LANE_DRAFT_STORE = "drafts";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isWorldPoint(value: unknown): value is WorldPoint {
  return Array.isArray(value) && value.length === 3 && value.every(isFiniteNumber);
}

function isTrackDocument(value: unknown): value is TrackDocument {
  if (!isRecord(value) || !isRecord(value.metadata) || !isRecord(value.metadata.mesh)) return false;
  const mesh = value.metadata.mesh;
  if (typeof mesh.url !== "string" || !mesh.url.trim()) return false;
  if (mesh.barrierMeshes !== undefined &&
    (!Array.isArray(mesh.barrierMeshes) || !mesh.barrierMeshes.every((name) => typeof name === "string"))) return false;
  if (value.pitLane === undefined) return true;
  if (!isRecord(value.pitLane)) return false;

  const pitLane = value.pitLane;
  if (!isFiniteNumber(pitLane.entryS) || !isFiniteNumber(pitLane.exitS) || !isFiniteNumber(pitLane.widthM)) return false;
  if (!Array.isArray(pitLane.centerline) || !pitLane.centerline.every(isWorldPoint)) return false;
  if (pitLane.boxes !== undefined &&
    (!Array.isArray(pitLane.boxes) || !pitLane.boxes.every((box) =>
      isRecord(box) && isFiniteNumber(box.slot) && isWorldPoint(box.position)))) return false;
  if (pitLane.wallOpenings !== undefined &&
    (!Array.isArray(pitLane.wallOpenings) || !pitLane.wallOpenings.every((opening) =>
      isRecord(opening) && isWorldPoint(opening.start) && isWorldPoint(opening.end) && isFiniteNumber(opening.radius)))) return false;
  if (pitLane.wallBarriers !== undefined &&
    (!Array.isArray(pitLane.wallBarriers) || !pitLane.wallBarriers.every((barrier) =>
      isRecord(barrier) && isWorldPoint(barrier.start) && isWorldPoint(barrier.end) &&
      isFiniteNumber(barrier.heightM) && isFiniteNumber(barrier.thicknessM)))) return false;
  if (pitLane.floorBarriers !== undefined &&
    (!Array.isArray(pitLane.floorBarriers) || !pitLane.floorBarriers.every((barrier) =>
      isRecord(barrier) && isWorldPoint(barrier.start) && isWorldPoint(barrier.end) &&
      isFiniteNumber(barrier.widthM) && isFiniteNumber(barrier.thicknessM)))) return false;
  return pitLane.removedModelBarriers === undefined ||
    (Array.isArray(pitLane.removedModelBarriers) &&
      pitLane.removedModelBarriers.every((name) => typeof name === "string"));
}

function editorAssetUrl(url: string): string {
  return /^(https?:|blob:|data:)/i.test(url) ? url : withBasePath(url);
}

function openPitLaneDraftDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === "undefined") {
    return Promise.reject(new Error("This browser does not support persistent pit-lane drafts."));
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(PIT_LANE_DRAFT_DB, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(PIT_LANE_DRAFT_STORE, { keyPath: "trackId" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("Could not open pit-lane draft storage."));
    request.onblocked = () => reject(new Error("Pit-lane draft storage is blocked by another tab."));
  });
}

async function readPitLaneDraft(trackId: string): Promise<PitLaneDraft | null> {
  const db = await openPitLaneDraftDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PIT_LANE_DRAFT_STORE, "readonly");
    const request = transaction.objectStore(PIT_LANE_DRAFT_STORE).get(trackId) as IDBRequest<PitLaneDraft | undefined>;
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error ?? new Error("Could not read the saved pit-lane draft."));
    transaction.oncomplete = () => db.close();
    transaction.onerror = () => {
      db.close();
      reject(transaction.error ?? new Error("Could not read the saved pit-lane draft."));
    };
    transaction.onabort = () => {
      db.close();
      reject(transaction.error ?? new Error("Reading the saved pit-lane draft was aborted."));
    };
  });
}

async function writePitLaneDraft(draft: PitLaneDraft): Promise<void> {
  const db = await openPitLaneDraftDb();
  return new Promise((resolve, reject) => {
    const transaction = db.transaction(PIT_LANE_DRAFT_STORE, "readwrite");
    transaction.objectStore(PIT_LANE_DRAFT_STORE).put(draft);
    transaction.oncomplete = () => {
      db.close();
      resolve();
    };
    transaction.onerror = () => {
      db.close();
      reject(transaction.error ?? new Error("Could not save the pit-lane draft."));
    };
    transaction.onabort = () => {
      db.close();
      reject(transaction.error ?? new Error("Saving the pit-lane draft was aborted."));
    };
  });
}

const PATH_AXES = [
  { axis: "X", index: 0 },
  { axis: "Y", index: 1 },
  { axis: "Z", index: 2 },
] as const;

const WALL_NAME = /track_collider_wall|barrier/i;

function isWallCollider(object: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (node.userData.collider === "wall" || node.name.startsWith("Track_Collider_Wall")) return true;
  }
  return false;
}

function makeWallColliderOverlay(root: THREE.Object3D, segments: Float32Array): THREE.Mesh {
  root.updateMatrixWorld(true);
  const worldToLocal = root.matrixWorld.clone().invert();
  const positions: number[] = [];
  const indices: number[] = [];
  const point = new THREE.Vector3();
  for (let i = 0; i + 5 < segments.length; i += 6) {
    const base = positions.length / 3;
    for (const [x, y, z] of [
      [segments[i], segments[i + 4], segments[i + 1]],
      [segments[i + 2], segments[i + 4], segments[i + 3]],
      [segments[i + 2], segments[i + 5], segments[i + 3]],
      [segments[i], segments[i + 5], segments[i + 1]],
    ]) {
      point.set(x, y, z).applyMatrix4(worldToLocal);
      positions.push(point.x, point.y, point.z);
    }
    indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({
    color: "#ff3b49",
    transparent: true,
    opacity: 0.62,
    side: THREE.DoubleSide,
    depthTest: false,
    depthWrite: false,
  }));
  mesh.name = "Nurburgring_Active_Wall_Colliders";
  mesh.userData.editorWallOverlay = true;
  mesh.renderOrder = 1000;
  return mesh;
}

function isModelBarrier(object: THREE.Object3D, configuredNames: readonly string[] = []): boolean {
  if (isWallCollider(object)) return false;
  for (let node: THREE.Object3D | null = object; node; node = node.parent) {
    if (WALL_NAME.test(node.name) ||
      configuredNames.some((name) => node.name === name || (node.name.startsWith(`${name}_chunk`) && /^\d+$/.test(node.name.slice(name.length + 6))))) return true;
  }
  return false;
}

function makeCapsule(start: WorldPoint, end: WorldPoint, radius: number): THREE.BufferGeometry {
  const ax = start[0];
  const az = start[2];
  const bx = end[0];
  const bz = end[2];
  const length = Math.hypot(bx - ax, bz - az);
  const angle = Math.atan2(bz - az, bx - ax);
  const points: number[] = [];
  const half = length / 2;
  for (let i = 0; i <= 8; i++) {
    const theta = angle + Math.PI / 2 + (Math.PI * i) / 8;
    points.push(bx + Math.cos(theta) * radius, end[1] + 0.1, bz + Math.sin(theta) * radius);
  }
  for (let i = 0; i <= 8; i++) {
    const theta = angle - Math.PI / 2 + (Math.PI * i) / 8;
    points.push(ax + Math.cos(theta) * radius, start[1] + 0.1, az + Math.sin(theta) * radius);
  }
  const center = new THREE.Vector3((ax + bx) / 2, (start[1] + end[1]) / 2 + 0.1, (az + bz) / 2);
  const positions = [...center.toArray()];
  for (let i = 0; i < points.length; i += 3) positions.push(points[i], points[i + 1], points[i + 2]);
  const indices: number[] = [];
  const count = points.length / 3;
  for (let i = 0; i < count; i++) indices.push(0, i + 1, ((i + 1) % count) + 1);
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function makeBarrierMesh(barrier: WallBarrierData, index: number, selected: boolean): THREE.Mesh {
  const [sx, sy, sz] = barrier.start;
  const [ex, ey, ez] = barrier.end;
  const dx = ex - sx;
  const dz = ez - sz;
  const length = Math.hypot(dx, dz);
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(barrier.thicknessM, barrier.heightM, Math.max(length, 0.1)),
    new THREE.MeshBasicMaterial({
      color: selected ? "#ffb347" : "#ff293c",
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      depthTest: false,
    })
  );
  mesh.position.set((sx + ex) / 2, (sy + ey) / 2 + barrier.heightM / 2, (sz + ez) / 2);
  mesh.rotation.y = Math.atan2(dx, dz);
  mesh.userData.barrierIndex = index;
  mesh.renderOrder = 10;
  return mesh;
}

function makeFloorBarrierMesh(barrier: FloorBarrierData, index: number, selected: boolean): THREE.Group {
  const [sx, sy, sz] = barrier.start;
  const [ex, ey, ez] = barrier.end;
  const dx = ex - sx;
  const dz = ez - sz;
  const length = Math.hypot(dx, dz);
  const color = selected ? "#ffd166" : "#ff6438";
  const group = new THREE.Group();
  const mesh = new THREE.Mesh(
    new THREE.BoxGeometry(barrier.widthM, barrier.thicknessM, Math.max(length, 0.1)),
    new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
      depthTest: false,
    })
  );
  mesh.position.set((sx + ex) / 2, (sy + ey) / 2 + 0.06 - barrier.thicknessM / 2, (sz + ez) / 2);
  mesh.rotation.y = Math.atan2(dx, dz);
  mesh.userData.floorBarrierIndex = index;
  mesh.renderOrder = 10;
  const outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(mesh.geometry),
    new THREE.LineBasicMaterial({ color: "#fff2a1", depthWrite: false, depthTest: false })
  );
  outline.position.copy(mesh.position);
  outline.rotation.copy(mesh.rotation);
  outline.userData.floorBarrierIndex = index;
  outline.renderOrder = 11;
  const centerline = new THREE.Line(
    new THREE.BufferGeometry().setFromPoints([
      new THREE.Vector3(sx, sy + 0.12, sz),
      new THREE.Vector3(ex, ey + 0.12, ez),
    ]),
    new THREE.LineBasicMaterial({ color: selected ? "#fff2a1" : "#ff3eb5", depthWrite: false, depthTest: false })
  );
  centerline.userData.floorBarrierIndex = index;
  centerline.renderOrder = 12;
  group.add(mesh, outline, centerline);
  return group;
}

export default function PitLaneEditor() {
  const viewportRef = useRef<HTMLDivElement>(null);
  const jsonFileInputRef = useRef<HTMLInputElement>(null);
  const sceneRef = useRef<THREE.Scene | null>(null);
  const cameraRef = useRef<THREE.PerspectiveCamera | null>(null);
  const controlsRef = useRef<OrbitControls | null>(null);
  const trackRootRef = useRef<THREE.Object3D | null>(null);
  const overlayRef = useRef<THREE.Group | null>(null);
  const raycasterRef = useRef(new THREE.Raycaster());
  const pointerRef = useRef(new THREE.Vector2());
  const sourceTrackDataRef = useRef<{ trackId: string; data: TrackDocument } | null>(null);
  const latestDraftRef = useRef<{ trackId: string; data: TrackDocument } | null>(null);
  const [tracks, setTracks] = useState<TrackChoice[]>([]);
  const [trackId, setTrackId] = useState("");
  const [trackData, setTrackData] = useState<TrackDocument | null>(null);
  const [savedDraft, setSavedDraft] = useState<PitLaneDraft | null>(null);
  const [draftSavedAt, setDraftSavedAt] = useState<number | null>(null);
  const [draftSaving, setDraftSaving] = useState(false);
  const [mode, setMode] = useState<EditMode>("path");
  const [selectedPathIndex, setSelectedPathIndex] = useState<number | null>(null);
  const [selectedBarrierIndex, setSelectedBarrierIndex] = useState<number | null>(null);
  const [selectedFloorBarrierIndex, setSelectedFloorBarrierIndex] = useState<number | null>(null);
  const [selectedModelBarrierName, setSelectedModelBarrierName] = useState<string | null>(null);
  const pathContinuationIndexRef = useRef<number | null>(null);
  const [pendingCutStart, setPendingCutStart] = useState<WorldPoint | null>(null);
  const [pendingBarrierStart, setPendingBarrierStart] = useState<WorldPoint | null>(null);
  const [addingBarrier, setAddingBarrier] = useState(false);
  const [slot, setSlot] = useState(0);
  const [cutRadius, setCutRadius] = useState(2.75);
  const [barrierHeight, setBarrierHeight] = useState(1.5);
  const [barrierThickness, setBarrierThickness] = useState(0.35);
  const [floorBarrierWidth, setFloorBarrierWidth] = useState(3);
  const [floorBarrierThickness, setFloorBarrierThickness] = useState(0.25);
  const [addingFloorBarrier, setAddingFloorBarrier] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [loadedFileName, setLoadedFileName] = useState<string | null>(null);

  latestDraftRef.current = trackData && trackId ? { trackId, data: trackData } : null;

  useEffect(() => {
    const container = viewportRef.current;
    if (!container) return;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#101722");
    scene.add(new THREE.HemisphereLight(0xffffff, 0x344055, 2));
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(1, 2, 1);
    scene.add(key);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100000);
    camera.position.set(0, 300, 450);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.setSize(container.clientWidth, container.clientHeight);
    container.appendChild(renderer.domElement);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.enableZoom = true;
    controls.mouseButtons.LEFT = THREE.MOUSE.PAN;
    controls.mouseButtons.MIDDLE = THREE.MOUSE.ROTATE;
    const overlay = new THREE.Group();
    scene.add(overlay);
    sceneRef.current = scene;
    cameraRef.current = camera;
    controlsRef.current = controls;
    overlayRef.current = overlay;
    let frame = 0;
    const render = () => {
      controls.update();
      renderer.render(scene, camera);
      frame = requestAnimationFrame(render);
    };
    render();
    const resize = () => {
      const width = container.clientWidth;
      const height = container.clientHeight;
      camera.aspect = width / Math.max(1, height);
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.domElement.remove();
      scene.clear();
      sceneRef.current = null;
      cameraRef.current = null;
      controlsRef.current = null;
      overlayRef.current = null;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(withBasePath("/tracks/index.json"))
      .then(async (response) => {
        if (!response.ok) throw new Error(`Track list request failed (${response.status})`);
        return (await response.json()) as TrackChoice[];
      })
      .then((items) => {
        if (cancelled) return;
        const pitTracks = items.filter((item) => item?.id && item?.name && item?.dataUrl);
        setTracks((current) => [...pitTracks, ...current.filter((track) => track.uploadedData)]);
        if (pitTracks.length) setTrackId((current) => current || pitTracks[0].id);
      })
      .catch((cause: unknown) => setError(cause instanceof Error ? cause.message : "Could not load the track list."));
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    const selected = tracks.find((track) => track.id === trackId);
    const scene = sceneRef.current;
    if (!selected || !scene) return;
    let cancelled = false;
    setBusy(true);
    setError("");
    setPendingCutStart(null);
    setPendingBarrierStart(null);
    setAddingBarrier(false);
    setSelectedPathIndex(null);
    setSelectedBarrierIndex(null);
    setSelectedFloorBarrierIndex(null);
    setSelectedModelBarrierName(null);
    pathContinuationIndexRef.current = null;
    sourceTrackDataRef.current = null;
    setSavedDraft(null);
    setDraftSavedAt(null);
    setDraftSaving(false);
    setTrackData(null);
    setLoadedFileName(selected.uploadedFileName ?? null);
    const previousRoot = trackRootRef.current;
    if (previousRoot) {
      scene.remove(previousRoot);
      previousRoot.traverse((object) => {
        if (!(object instanceof THREE.Mesh)) return;
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) material.dispose();
      });
      trackRootRef.current = null;
    }
    const dataRequest = selected.uploadedData
      ? Promise.resolve(selected.uploadedData)
      : selected.dataUrl
        ? fetch(editorAssetUrl(selected.dataUrl)).then(async (response) => {
            if (!response.ok) throw new Error(`Track data request failed (${response.status})`);
            return (await response.json()) as TrackDocument;
          })
        : Promise.reject(new Error("The selected JSON file is unavailable."));
    dataRequest
      .then(async (data) => {
        const url = data.metadata.mesh?.url;
        if (typeof url !== "string") throw new Error("This track has no GLB URL in its metadata.");
        const gltf = await createGltfLoader().loadAsync(editorAssetUrl(url));
        if (cancelled) {
          gltf.scene.traverse((object) => {
            if (object instanceof THREE.Mesh) object.geometry.dispose();
          });
          return;
        }
        const draft = await readPitLaneDraft(selected.id);
        if (cancelled) {
          gltf.scene.traverse((object) => {
            if (object instanceof THREE.Mesh) object.geometry.dispose();
          });
          return;
        }
        sourceTrackDataRef.current = { trackId: selected.id, data };
        setSavedDraft(draft);
        setDraftSavedAt(draft?.savedAt ?? null);
        let activeWallOverlay = false;
        if (selected.id === "nurburgring_gp_2016") {
          setActiveTrack(selected.id, data as unknown as RawTrackJson);
          const walls = trackColliders(gltf.scene).walls.segments;
          gltf.scene.add(makeWallColliderOverlay(gltf.scene, walls));
          activeWallOverlay = true;
        }
        gltf.scene.traverse((object) => {
          if (
            !(object instanceof THREE.Mesh) ||
            (!isModelBarrier(object, data.metadata.mesh?.barrierMeshes) && !isWallCollider(object))
          ) return;
          object.visible =
            !(data.pitLane?.removedModelBarriers ?? []).includes(object.name) &&
            !(activeWallOverlay && isWallCollider(object));
          if (activeWallOverlay && isWallCollider(object)) return;
          const wallMaterial = new THREE.MeshBasicMaterial({
            color: "#ff3b49",
            transparent: true,
            opacity: 0.62,
            side: THREE.DoubleSide,
            depthWrite: false,
          });
          object.material = Array.isArray(object.material) ? object.material.map(() => wallMaterial) : wallMaterial;
        });
        scene.add(gltf.scene);
        trackRootRef.current = gltf.scene;
        setTrackData(data);
        setSlot(data.pitLane?.boxes?.length ?? 0);
        const bounds = new THREE.Box3().setFromObject(gltf.scene);
        const routeBounds = new THREE.Box3().setFromPoints(
          (data.pitLane?.centerline ?? []).map((point) => new THREE.Vector3(point[0], point[1], point[2]))
        );
        const focusBounds = routeBounds.isEmpty() ? bounds : routeBounds;
        const center = focusBounds.getCenter(new THREE.Vector3());
        const size = focusBounds.getSize(new THREE.Vector3());
        const extent = Math.max(size.x, size.y, size.z, 100);
        const camera = cameraRef.current;
        const controls = controlsRef.current;
        if (camera && controls) {
          camera.position.set(center.x + extent * 0.65, center.y + extent * 0.75, center.z + extent * 0.8);
          camera.near = Math.max(0.1, extent / 10000);
          camera.far = extent * 20;
          camera.updateProjectionMatrix();
          controls.target.copy(center);
          controls.update();
        }
      })
      .catch((cause: unknown) => {
        if (!cancelled) setError(cause instanceof Error ? cause.message : "Could not load the selected track.");
      })
      .finally(() => {
        if (!cancelled) setBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [trackId, tracks]);

  useEffect(() => {
    if (!trackData || !trackId || busy) return;
    const source = sourceTrackDataRef.current;
    if (!source || source.trackId !== trackId) return;
    if (JSON.stringify(trackData) === JSON.stringify(source.data)) return;
    setDraftSaving(true);
    const timeout = window.setTimeout(() => {
      const draft = { trackId, savedAt: Date.now(), data: trackData };
      void writePitLaneDraft(draft).then(() => {
        setSavedDraft(draft);
        setDraftSavedAt(draft.savedAt);
        setDraftSaving(false);
      }).catch((cause: unknown) => {
        setDraftSaving(false);
        setError(cause instanceof Error ? `Autosave failed: ${cause.message}` : "Autosave failed.");
      });
    }, 700);
    return () => window.clearTimeout(timeout);
  }, [busy, trackData, trackId]);

  useEffect(() => {
    const saveBeforeExit = () => {
      const current = latestDraftRef.current;
      const source = sourceTrackDataRef.current;
      if (!current || !source || source.trackId !== current.trackId ||
        JSON.stringify(current.data) === JSON.stringify(source.data)) return;
      void writePitLaneDraft({ ...current, savedAt: Date.now() }).catch((cause: unknown) => {
        console.error("Could not persist pit-lane draft before leaving.", cause);
      });
    };
    window.addEventListener("pagehide", saveBeforeExit);
    return () => window.removeEventListener("pagehide", saveBeforeExit);
  }, []);

  const pitLane = trackData?.pitLane;
  const selectedBarrier = selectedBarrierIndex === null
    ? undefined
    : pitLane?.wallBarriers?.[selectedBarrierIndex];
  const selectedFloorBarrier = selectedFloorBarrierIndex === null
    ? undefined
    : pitLane?.floorBarriers?.[selectedFloorBarrierIndex];
  const selectedBarrierLengthM = selectedBarrier
    ? Math.hypot(
        selectedBarrier.end[0] - selectedBarrier.start[0],
        selectedBarrier.end[2] - selectedBarrier.start[2]
      )
    : 0;
  const selectedFloorBarrierLengthM = selectedFloorBarrier
      ? Math.hypot(
          selectedFloorBarrier.end[0] - selectedFloorBarrier.start[0],
          selectedFloorBarrier.end[2] - selectedFloorBarrier.start[2]
        )
      : 0;
  useEffect(() => {
      const root = trackRootRef.current;
      if (!root || !trackData) return;
      const removed = new Set(trackData.pitLane?.removedModelBarriers ?? []);
      const configuredNames = trackData.metadata.mesh?.barrierMeshes;
      root.traverse((object) => {
        if (!(object instanceof THREE.Mesh) || !isModelBarrier(object, configuredNames)) return;
        object.visible = !removed.has(object.name);
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) material.color?.set(object.name === selectedModelBarrierName ? "#ffb347" : "#ff293c");
      });
  }, [trackData, selectedModelBarrierName]);

  useEffect(() => {
    const overlay = overlayRef.current;
    if (!overlay || !trackData) return;
    for (const child of [...overlay.children]) {
      child.traverse((object) => {
        if (!(object instanceof THREE.Mesh || object instanceof THREE.Line)) return;
        object.geometry.dispose();
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) material.dispose();
      });
      overlay.remove(child);
    }
    const route = trackData.pitLane?.centerline ?? [];
    if (route.length >= 2) {
      const points = route.map(([x, y, z]) => new THREE.Vector3(x, y + 0.6, z));
      const curve = new THREE.CatmullRomCurve3(points);
      const geometry = new THREE.TubeGeometry(curve, Math.max(32, route.length * 3), 0.4, 8, false);
      overlay.add(new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ color: "#31e6ff" })));
    }
    route.forEach(([x, y, z], index) => {
      const selected = index === selectedPathIndex;
      const marker = new THREE.Mesh(
        new THREE.SphereGeometry(selected ? 1.15 : 0.7, 10, 8),
        new THREE.MeshBasicMaterial({ color: selected ? "#ffb347" : "#31e6ff" })
      );
      marker.position.set(x, y + 0.3, z);
      marker.userData.pathIndex = index;
      overlay.add(marker);
    });
    for (const box of trackData.pitLane?.boxes ?? []) {
      const [x, y, z] = box.position;
      const marker = new THREE.Mesh(
        new THREE.BoxGeometry(2.2, 0.3, 4.5),
        new THREE.MeshBasicMaterial({ color: "#ffe45c", transparent: true, opacity: 0.85 })
      );
      marker.position.set(x, y + 0.35, z);
      overlay.add(marker);
    }
    for (const opening of trackData.pitLane?.wallOpenings ?? []) {
      const geometry = makeCapsule(opening.start, opening.end, opening.radius);
      overlay.add(new THREE.Mesh(
        geometry,
        new THREE.MeshBasicMaterial({ color: "#4bff83", transparent: true, opacity: 0.38, side: THREE.DoubleSide })
      ));
      const line = new THREE.BufferGeometry().setFromPoints([
        new THREE.Vector3(...opening.start),
        new THREE.Vector3(...opening.end),
      ]);
      overlay.add(new THREE.Line(line, new THREE.LineBasicMaterial({ color: "#4bff83" })));
    }
    for (const [index, barrier] of (trackData.pitLane?.wallBarriers ?? []).entries()) {
      overlay.add(makeBarrierMesh(barrier, index, index === selectedBarrierIndex));
    }
    for (const [index, barrier] of (trackData.pitLane?.floorBarriers ?? []).entries()) {
      overlay.add(makeFloorBarrierMesh(barrier, index, index === selectedFloorBarrierIndex));
    }
    if (pendingCutStart) {
      const marker = new THREE.Mesh(new THREE.SphereGeometry(1.2, 10, 8), new THREE.MeshBasicMaterial({ color: "#4bff83" }));
      marker.position.set(...pendingCutStart);
      overlay.add(marker);
    }
    if (pendingBarrierStart) {
      const marker = new THREE.Mesh(new THREE.SphereGeometry(1.2, 10, 8), new THREE.MeshBasicMaterial({ color: "#ff293c" }));
      marker.position.set(...pendingBarrierStart);
      overlay.add(marker);
    }
  }, [trackData, pendingCutStart, pendingBarrierStart, selectedPathIndex, selectedBarrierIndex, selectedFloorBarrierIndex]);

  const addWorldPoint = useCallback((point: WorldPoint) => {
    if (!trackData) return;
    const current = trackData.pitLane ?? {
      entryS: 0,
      exitS: 0,
      widthM: 10,
      centerline: [],
      boxes: [],
      wallOpenings: [],
      wallBarriers: [],
      floorBarriers: [],
      removedModelBarriers: [],
    };
    if (mode === "path") {
      const centerline = [...current.centerline];
      const continuationIndex = pathContinuationIndexRef.current;
      const insertAt = continuationIndex === null
        ? centerline.length
        : Math.min(centerline.length, continuationIndex + 1);
      centerline.splice(insertAt, 0, point);
      setTrackData({ ...trackData, pitLane: { ...current, centerline } });
      pathContinuationIndexRef.current = insertAt;
      setSelectedPathIndex(insertAt);
    } else if (mode === "box") {
      const boxes = [...(current.boxes ?? []), { slot, position: point }];
      setTrackData({ ...trackData, pitLane: { ...current, boxes } });
      setSlot(slot + 1);
    } else if (mode === "cut") {
      if (!pendingCutStart) {
        setPendingCutStart(point);
      } else {
        const wallOpenings = [
          ...(current.wallOpenings ?? []),
          { start: pendingCutStart, end: point, radius: cutRadius },
        ];
        setTrackData({ ...trackData, pitLane: { ...current, wallOpenings } });
        setPendingCutStart(null);
      }
    } else if (mode === "floor") {
      if (!addingFloorBarrier) return;
      if (!pendingBarrierStart) {
        setSelectedFloorBarrierIndex(null);
        setSelectedBarrierIndex(null);
        setSelectedModelBarrierName(null);
        setPendingBarrierStart(point);
      } else {
        if (Math.hypot(point[0] - pendingBarrierStart[0], point[2] - pendingBarrierStart[2]) < 0.1) {
          setError("Floor barrier endpoints must be at least 0.1 m apart.");
          return;
        }
        const floorBarriers = [
          ...(current.floorBarriers ?? []),
          { start: pendingBarrierStart, end: point, widthM: floorBarrierWidth, thicknessM: floorBarrierThickness },
        ];
        setTrackData({ ...trackData, pitLane: { ...current, floorBarriers } });
        setSelectedFloorBarrierIndex(floorBarriers.length - 1);
        setPendingBarrierStart(null);
        setAddingFloorBarrier(false);
        setError("");
      }
    } else if (!pendingBarrierStart) {
      if (!addingBarrier) return;
      setSelectedBarrierIndex(null);
      setSelectedFloorBarrierIndex(null);
      setSelectedModelBarrierName(null);
      setPendingBarrierStart(point);
    } else {
      if (Math.hypot(point[0] - pendingBarrierStart[0], point[2] - pendingBarrierStart[2]) < 0.1) {
        setError("Barrier endpoints must be at least 0.1 m apart.");
        return;
      }
      const wallBarriers = [
        ...(current.wallBarriers ?? []),
        { start: pendingBarrierStart, end: point, heightM: barrierHeight, thicknessM: barrierThickness },
      ];
      setTrackData({ ...trackData, pitLane: { ...current, wallBarriers } });
      setSelectedBarrierIndex(wallBarriers.length - 1);
      setPendingBarrierStart(null);
      setAddingBarrier(false);
      setError("");
    }
  }, [
    addingBarrier,
    addingFloorBarrier,
    barrierHeight,
    barrierThickness,
    cutRadius,
    floorBarrierThickness,
    floorBarrierWidth,
    mode,
    pendingBarrierStart,
    pendingCutStart,
    selectedPathIndex,
    slot,
    trackData,
  ]);

  useEffect(() => {
    const renderer = viewportRef.current?.querySelector("canvas");
    const root = trackRootRef.current;
    if (!renderer || !root) return;
    let downX = 0;
    let downY = 0;
    const onDown = (event: PointerEvent) => {
      downX = event.clientX;
      downY = event.clientY;
    };
    const onUp = (event: PointerEvent) => {
      if (event.button !== 0) return;
      if (Math.hypot(event.clientX - downX, event.clientY - downY) > 4) return;
      const bounds = renderer.getBoundingClientRect();
      pointerRef.current.set(
        ((event.clientX - bounds.left) / bounds.width) * 2 - 1,
        -((event.clientY - bounds.top) / bounds.height) * 2 + 1
      );
      const camera = cameraRef.current;
      if (!camera) return;
      const raycaster = raycasterRef.current;
      raycaster.setFromCamera(pointerRef.current, camera);
      const overlay = overlayRef.current;
      if (overlay) {
        const overlayHits = raycaster.intersectObject(overlay, true);
        const barrierHit = mode === "barrier" && !addingBarrier
          ? overlayHits.find((candidate) => Number.isInteger(candidate.object.userData.barrierIndex))
          : undefined;
        const barrierIndex = barrierHit?.object.userData.barrierIndex;
        if (typeof barrierIndex === "number" && Number.isInteger(barrierIndex)) {
          setSelectedBarrierIndex(barrierIndex);
          setSelectedFloorBarrierIndex(null);
          setSelectedModelBarrierName(null);
          setPendingBarrierStart(null);
          const barrier = trackData?.pitLane?.wallBarriers?.[barrierIndex];
          if (barrier) {
            setBarrierHeight(barrier.heightM);
            setBarrierThickness(barrier.thicknessM);
          }
          return;
        }
        const floorHit = mode === "floor" && !addingFloorBarrier
          ? overlayHits.find((candidate) => Number.isInteger(candidate.object.userData.floorBarrierIndex))
          : undefined;
        const floorIndex = floorHit?.object.userData.floorBarrierIndex;
        if (typeof floorIndex === "number" && Number.isInteger(floorIndex)) {
          setSelectedFloorBarrierIndex(floorIndex);
          setSelectedBarrierIndex(null);
          setSelectedModelBarrierName(null);
          setPendingBarrierStart(null);
          const barrier = trackData?.pitLane?.floorBarriers?.[floorIndex];
          if (barrier) {
            setFloorBarrierWidth(barrier.widthM);
            setFloorBarrierThickness(barrier.thicknessM);
          }
          return;
        }
        const pathMarker = overlayHits
          .find((candidate) => Number.isInteger(candidate.object.userData.pathIndex));
        const pathIndex = pathMarker?.object.userData.pathIndex;
        if (typeof pathIndex === "number" && Number.isInteger(pathIndex)) {
          pathContinuationIndexRef.current = pathIndex;
          setSelectedPathIndex(pathIndex);
          return;
        }
      }
      const hits = raycaster.intersectObject(root, true);
      const canSelectModelBarrier =
        (mode === "barrier" && !addingBarrier) || (mode === "floor" && !addingFloorBarrier);
      const modelBarrierHit = canSelectModelBarrier
        ? hits.find((candidate) => isModelBarrier(candidate.object, trackData?.metadata.mesh?.barrierMeshes))
        : undefined;
      if (modelBarrierHit) {
        setSelectedModelBarrierName(modelBarrierHit.object.name);
        setSelectedBarrierIndex(null);
        setSelectedFloorBarrierIndex(null);
        setPendingBarrierStart(null);
        return;
      }
      if (canSelectModelBarrier) return;
      const preferred = hits.find((hit) => {
        const object = hit.object;
        return object.userData.surface || /road|pit|track_collider/i.test(object.name);
      });
      const hit = preferred ?? hits[0];
      if (!hit) return;
      addWorldPoint([hit.point.x, hit.point.y, hit.point.z]);
    };
    renderer.addEventListener("pointerdown", onDown);
    renderer.addEventListener("pointerup", onUp);
    return () => {
      renderer.removeEventListener("pointerdown", onDown);
      renderer.removeEventListener("pointerup", onUp);
    };
  }, [addWorldPoint, trackData, mode, addingBarrier, addingFloorBarrier, trackId, busy]);

  const updatePitLane = (field: "entryS" | "exitS" | "widthM", value: number) => {
    if (!trackData) return;
    const current = trackData.pitLane ?? { entryS: 0, exitS: 0, widthM: 10, centerline: [], boxes: [], wallOpenings: [], wallBarriers: [] };
    setTrackData({ ...trackData, pitLane: { ...current, [field]: value } });
  };

  const updateSelectedPathPoint = (axis: 0 | 1 | 2, value: number) => {
    if (!trackData?.pitLane || selectedPathIndex === null || !Number.isFinite(value)) return;
    const centerline = trackData.pitLane.centerline.map((point) => [...point]);
    const point = centerline[selectedPathIndex];
    if (!point) return;
    point[axis] = value;
    setTrackData({ ...trackData, pitLane: { ...trackData.pitLane, centerline } });
  };

  const updateSelectedBarrier = (update: Partial<WallBarrierData>) => {
    if (!trackData?.pitLane || selectedBarrierIndex === null) return;
    const wallBarriers = [...(trackData.pitLane.wallBarriers ?? [])];
    const barrier = wallBarriers[selectedBarrierIndex];
    if (!barrier) return;
    wallBarriers[selectedBarrierIndex] = { ...barrier, ...update };
    setTrackData({ ...trackData, pitLane: { ...trackData.pitLane, wallBarriers } });
  };

  const updateSelectedBarrierPoint = (endpoint: "start" | "end", axis: 0 | 1 | 2, value: number) => {
    if (!Number.isFinite(value) || !trackData?.pitLane || selectedBarrierIndex === null) return;
    const barrier = trackData.pitLane.wallBarriers?.[selectedBarrierIndex];
    if (!barrier) return;
    const point = [...barrier[endpoint]] as WorldPoint;
    point[axis] = value;
    updateSelectedBarrier({ [endpoint]: point });
  };

  const updateSelectedFloorBarrier = (update: Partial<FloorBarrierData>) => {
    if (!trackData?.pitLane || selectedFloorBarrierIndex === null) return;
    const floorBarriers = [...(trackData.pitLane.floorBarriers ?? [])];
    const barrier = floorBarriers[selectedFloorBarrierIndex];
    if (!barrier) return;
    floorBarriers[selectedFloorBarrierIndex] = { ...barrier, ...update };
    setTrackData({ ...trackData, pitLane: { ...trackData.pitLane, floorBarriers } });
  };

  const updateSelectedFloorBarrierPoint = (endpoint: "start" | "end", axis: 0 | 1 | 2, value: number) => {
    if (!Number.isFinite(value) || !trackData?.pitLane || selectedFloorBarrierIndex === null) return;
    const barrier = trackData.pitLane.floorBarriers?.[selectedFloorBarrierIndex];
    if (!barrier) return;
    const point = [...barrier[endpoint]] as WorldPoint;
    point[axis] = value;
    updateSelectedFloorBarrier({ [endpoint]: point });
  };

  const deleteSelectedBarrier = () => {
    if (!trackData?.pitLane || selectedBarrierIndex === null) return;
    const wallBarriers = [...(trackData.pitLane.wallBarriers ?? [])];
    if (!wallBarriers[selectedBarrierIndex]) return;
    wallBarriers.splice(selectedBarrierIndex, 1);
    setTrackData({ ...trackData, pitLane: { ...trackData.pitLane, wallBarriers } });
    setSelectedBarrierIndex(null);
    setError("");
  };

  const deleteSelectedFloorBarrier = () => {
    if (!trackData?.pitLane || selectedFloorBarrierIndex === null) return;
    const floorBarriers = [...(trackData.pitLane.floorBarriers ?? [])];
    if (!floorBarriers[selectedFloorBarrierIndex]) return;
    floorBarriers.splice(selectedFloorBarrierIndex, 1);
    setTrackData({ ...trackData, pitLane: { ...trackData.pitLane, floorBarriers } });
    setSelectedFloorBarrierIndex(null);
    setError("");
  };

  const deleteSelectedModelBarrier = () => {
    if (!trackData?.pitLane || selectedModelBarrierName === null) return;
    const removedModelBarriers = [
      ...new Set([...(trackData.pitLane.removedModelBarriers ?? []), selectedModelBarrierName]),
    ];
    setTrackData({
      ...trackData,
      pitLane: { ...trackData.pitLane, removedModelBarriers },
    });
    setSelectedModelBarrierName(null);
    setError("");
  };

  const splitSelectedBarrier = () => {
    if (!trackData?.pitLane || selectedBarrierIndex === null) return;
    const wallBarriers = [...(trackData.pitLane.wallBarriers ?? [])];
    const barrier = wallBarriers[selectedBarrierIndex];
    if (!barrier) return;
    const midpoint = barrier.start.map((value, axis) => (value + barrier.end[axis]) / 2) as WorldPoint;
    wallBarriers.splice(
      selectedBarrierIndex,
      1,
      { ...barrier, end: midpoint },
      { ...barrier, start: midpoint }
    );
    setTrackData({ ...trackData, pitLane: { ...trackData.pitLane, wallBarriers } });
    setSelectedBarrierIndex(selectedBarrierIndex);
  };

  const splitSelectedFloorBarrier = () => {
    if (!trackData?.pitLane || selectedFloorBarrierIndex === null) return;
    const floorBarriers = [...(trackData.pitLane.floorBarriers ?? [])];
    const barrier = floorBarriers[selectedFloorBarrierIndex];
    if (!barrier) return;
    const midpoint = barrier.start.map((value, axis) => (value + barrier.end[axis]) / 2) as WorldPoint;
    floorBarriers.splice(
      selectedFloorBarrierIndex,
      1,
      { ...barrier, end: midpoint },
      { ...barrier, start: midpoint }
    );
    setTrackData({ ...trackData, pitLane: { ...trackData.pitLane, floorBarriers } });
    setSelectedFloorBarrierIndex(selectedFloorBarrierIndex);
  };

  const appendAtEnd = () => {
    pathContinuationIndexRef.current = null;
    setSelectedPathIndex(null);
  };

  const clearPathPoints = () => {
    if (!trackData?.pitLane?.centerline.length) return;
    if (!window.confirm("Clear all pit-lane path points? This cannot be undone.")) return;
    pathContinuationIndexRef.current = null;
    setSelectedPathIndex(null);
    setTrackData({
      ...trackData,
      pitLane: { ...trackData.pitLane, centerline: [] },
    });
  };

  const setManualWallCuts = (enabled: boolean) => {
    if (!trackData) return;
    const current = trackData.pitLane ?? { entryS: 0, exitS: 0, widthM: 10, centerline: [], boxes: [], wallBarriers: [] };
    setTrackData({
      ...trackData,
      pitLane: {
        ...current,
        wallOpenings: enabled ? (current.wallOpenings ?? []) : undefined,
      },
    });
  };

  const undo = () => {
    if (!trackData?.pitLane) return;
    if (mode === "cut" && pendingCutStart) {
      setPendingCutStart(null);
      return;
    }
    if (mode === "barrier" && pendingBarrierStart) {
      setPendingBarrierStart(null);
      setAddingBarrier(false);
      return;
    }
    if (mode === "floor" && pendingBarrierStart) {
      setPendingBarrierStart(null);
      setAddingFloorBarrier(false);
      return;
    }
    if (mode === "path") {
      const centerline = [...trackData.pitLane.centerline];
      const removeAt = selectedPathIndex ?? centerline.length - 1;
      if (removeAt < 0) return;
      centerline.splice(removeAt, 1);
      setTrackData({
        ...trackData,
        pitLane: { ...trackData.pitLane, centerline },
      });
      const nextSelectedIndex = centerline.length
        ? Math.min(removeAt > 0 ? removeAt - 1 : 0, centerline.length - 1)
        : null;
      pathContinuationIndexRef.current = nextSelectedIndex;
      setSelectedPathIndex(nextSelectedIndex);
    } else if (mode === "box") {
      setTrackData({
        ...trackData,
        pitLane: { ...trackData.pitLane, boxes: (trackData.pitLane.boxes ?? []).slice(0, -1) },
      });
      setSlot(Math.max(0, slot - 1));
    } else if (mode === "cut") {
      setTrackData({
        ...trackData,
        pitLane: { ...trackData.pitLane, wallOpenings: (trackData.pitLane.wallOpenings ?? []).slice(0, -1) },
      });
    } else if (mode === "barrier") {
      setTrackData({
        ...trackData,
        pitLane: { ...trackData.pitLane, wallBarriers: (trackData.pitLane.wallBarriers ?? []).slice(0, -1) },
      });
      if (selectedBarrierIndex === (trackData.pitLane.wallBarriers?.length ?? 0) - 1) {
        setSelectedBarrierIndex(null);
      }
    } else {
      setTrackData({
        ...trackData,
        pitLane: { ...trackData.pitLane, floorBarriers: (trackData.pitLane.floorBarriers ?? []).slice(0, -1) },
      });
      if (selectedFloorBarrierIndex === (trackData.pitLane.floorBarriers?.length ?? 0) - 1) {
        setSelectedFloorBarrierIndex(null);
      }
    }
  };

  const save = () => {
    if (!trackData || !trackId) return;
    const draft = { trackId, savedAt: Date.now(), data: trackData };
    void writePitLaneDraft(draft).then(() => {
      setSavedDraft(draft);
      setDraftSavedAt(draft.savedAt);
      setDraftSaving(false);
    }).catch((cause: unknown) => {
      setError(cause instanceof Error ? `Could not persist draft: ${cause.message}` : "Could not persist draft.");
    });
    const blob = new Blob([`${JSON.stringify(trackData, null, 2)}\n`], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = tracks.find((track) => track.id === trackId)?.uploadedFileName ?? `${trackId}-track_data.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const loadJsonFile = async (file: File, input: HTMLInputElement) => {
    setError("");
    try {
      const parsed: unknown = JSON.parse(await file.text());
      if (!isTrackDocument(parsed)) {
        throw new Error("The JSON must contain a mesh URL and valid pit-lane data.");
      }
      const slug = file.name.replace(/\.json$/i, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
      const importedTrack: TrackChoice = {
        id: `imported-${slug || "track"}`,
        name: `Imported · ${file.name}`,
        uploadedData: parsed,
        uploadedFileName: file.name,
      };
      setTracks((current) => [...current.filter((track) => !track.uploadedData), importedTrack]);
      setTrackId(importedTrack.id);
    } catch (cause: unknown) {
      setError(cause instanceof Error ? `Could not load JSON: ${cause.message}` : "Could not load JSON.");
    } finally {
      input.value = "";
    }
  };

  const restoreSavedDraft = () => {
    if (!savedDraft || savedDraft.trackId !== trackId) return;
    setTrackData(savedDraft.data);
    setSlot(savedDraft.data.pitLane?.boxes?.length ?? 0);
    setDraftSavedAt(savedDraft.savedAt);
  };

  const hasRestorableDraft = !!savedDraft && savedDraft.trackId === trackId && !!trackData &&
    JSON.stringify(savedDraft.data) !== JSON.stringify(trackData);
  const draftStatus = draftSaving
    ? "Saving recovery draft…"
    : draftSavedAt
      ? `Recovery draft saved ${new Date(draftSavedAt).toLocaleTimeString()}`
      : "";

  const styles: Record<string, React.CSSProperties> = {
    page: { height: "100dvh", display: "grid", gridTemplateRows: "auto 1fr", background: "#0b1017", color: "#eef4fb", fontFamily: "var(--font-geist), sans-serif" },
    toolbar: { display: "flex", flexWrap: "wrap", alignItems: "center", gap: 10, padding: "12px 16px", borderBottom: "1px solid #293747", background: "#111a25" },
    field: { display: "grid", gap: 4, fontSize: 11, color: "#a9bacb", textTransform: "uppercase" as const, letterSpacing: ".06em" },
    input: { minWidth: 105, color: "#f4f7fa", background: "#1a2735", border: "1px solid #36485a", borderRadius: 5, padding: "8px 10px" },
    button: { color: "#f4f7fa", background: "#1a2735", border: "1px solid #405366", borderRadius: 5, padding: "9px 12px", cursor: "pointer" },
    viewport: { minHeight: 0, position: "relative" as const, overflow: "hidden" },
    help: { position: "absolute" as const, left: 12, bottom: 12, maxWidth: 500, padding: 10, borderRadius: 6, background: "#0b1017dd", color: "#d9e5ef", fontSize: 12, lineHeight: 1.5, pointerEvents: "none" as const },
  };

  return (
    <main style={styles.page}>
      <div style={styles.toolbar}>
        <label style={styles.field}>
          Circuit
          <select style={styles.input} value={trackId} onChange={(event) => setTrackId(event.target.value)}>
            {tracks.map((track) => <option key={track.id} value={track.id}>{track.name} ({track.id})</option>)}
          </select>
        </label>
        <input
          ref={jsonFileInputRef}
          type="file"
          accept=".json,application/json"
          style={{ display: "none" }}
          onChange={(event) => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (file) void loadJsonFile(file, input);
          }}
        />
        <button style={styles.button} onClick={() => jsonFileInputRef.current?.click()} disabled={busy}>
          Load JSON
        </button>
        <label style={styles.field}>
          Edit
          <select style={styles.input} value={mode} onChange={(event) => { setMode(event.target.value as EditMode); setPendingCutStart(null); setPendingBarrierStart(null); setAddingBarrier(false); setAddingFloorBarrier(false); setSelectedBarrierIndex(null); setSelectedFloorBarrierIndex(null); setSelectedModelBarrierName(null); }}>
            <option value="path">Pit-lane path</option>
            <option value="box">Pit boxes</option>
            <option value="cut">Wall opening</option>
            <option value="barrier">Red barrier editor</option>
            <option value="floor">Red floor barrier editor</option>
          </select>
        </label>
        <label style={styles.field}>Entry S (m)<input style={styles.input} type="number" value={pitLane?.entryS ?? 0} onChange={(event) => updatePitLane("entryS", Number(event.target.value))} /></label>
        <label style={styles.field}>Exit S (m)<input style={styles.input} type="number" value={pitLane?.exitS ?? 0} onChange={(event) => updatePitLane("exitS", Number(event.target.value))} /></label>
        <label style={styles.field}>Lane width (m)<input style={styles.input} type="number" min="4" value={pitLane?.widthM ?? 10} onChange={(event) => updatePitLane("widthM", Number(event.target.value))} /></label>
        {mode === "box" && <label style={styles.field}>Next box slot<input style={styles.input} type="number" min="0" value={slot} onChange={(event) => setSlot(Number(event.target.value))} /></label>}
        {mode === "cut" && <label style={styles.field}>Cut radius (m)<input style={styles.input} type="number" min="0.5" max="4.5" step="0.25" value={cutRadius} onChange={(event) => setCutRadius(Math.max(0.5, Math.min(4.5, Number(event.target.value))))} /></label>}
        {mode === "barrier" && <>
          <button
            style={{ ...styles.button, background: addingBarrier ? "#54252b" : "#1a2735" }}
            onClick={() => {
              setAddingBarrier(!addingBarrier);
              setPendingBarrierStart(null);
              setSelectedBarrierIndex(null);
              setError("");
            }}
          >
            {addingBarrier ? "Cancel adding barrier" : "Add new barrier"}
          </button>
          <label style={styles.field}>Barrier height (m)<input style={styles.input} type="number" min="0.25" max="5" step="0.25" value={barrierHeight} onChange={(event) => { const value = Math.max(0.25, Math.min(5, Number(event.target.value))); setBarrierHeight(value); if (selectedBarrier) updateSelectedBarrier({ heightM: value }); }} /></label>
          <label style={styles.field}>Barrier thickness (m)<input style={styles.input} type="number" min="0.1" max="1.5" step="0.05" value={barrierThickness} onChange={(event) => { const value = Math.max(0.1, Math.min(1.5, Number(event.target.value))); setBarrierThickness(value); if (selectedBarrier) updateSelectedBarrier({ thicknessM: value }); }} /></label>
          {selectedModelBarrierName && <>
            <span style={{ ...styles.field, color: "#ffb347" }}>Model barrier: {selectedModelBarrierName}</span>
            <button
              style={{ ...styles.button, background: "#54252b", borderColor: "#a7434d" }}
              onClick={deleteSelectedModelBarrier}
            >
              Delete selected model barrier
            </button>
          </>}
          {selectedBarrier && <>
            <span style={{ ...styles.field, color: "#ffb347" }}>Selected red barrier {(selectedBarrierIndex ?? 0) + 1}</span>
            {(["start", "end"] as const).flatMap((endpoint) =>
              PATH_AXES.map(({ axis, index }) => (
                <label style={styles.field} key={`barrier-${endpoint}-${axis}`}>
                  {endpoint} {axis} (m)
                  <input
                    style={styles.input}
                    type="number"
                    step="0.1"
                    value={selectedBarrier[endpoint][index]}
                    onChange={(event) => updateSelectedBarrierPoint(endpoint, index, Number(event.target.value))}
                  />
                </label>
              ))
            )}
            <button style={styles.button} onClick={splitSelectedBarrier} disabled={selectedBarrierLengthM < 0.2}>
              Split selected barrier
            </button>
            <button
              style={{ ...styles.button, background: "#54252b", borderColor: "#a7434d" }}
              onClick={deleteSelectedBarrier}
            >
              Delete selected barrier
            </button>
          </>}
        </>}
        {mode === "floor" && <>
          <button
            style={{ ...styles.button, background: addingFloorBarrier ? "#54252b" : "#1a2735" }}
            onClick={() => {
              setAddingFloorBarrier(!addingFloorBarrier);
              setPendingBarrierStart(null);
              setSelectedFloorBarrierIndex(null);
              setSelectedBarrierIndex(null);
              setSelectedModelBarrierName(null);
              setError("");
            }}
          >
            {addingFloorBarrier ? "Cancel adding floor barrier" : "Add floor barrier"}
          </button>
          <label style={styles.field}>Floor width (m)<input style={styles.input} type="number" min="0.1" max="20" step="0.1" value={floorBarrierWidth} onChange={(event) => { const value = Math.max(0.1, Math.min(20, Number(event.target.value))); setFloorBarrierWidth(value); if (selectedFloorBarrier) updateSelectedFloorBarrier({ widthM: value }); }} /></label>
          <label style={styles.field}>Floor thickness (m)<input style={styles.input} type="number" min="0.05" max="5" step="0.05" value={floorBarrierThickness} onChange={(event) => { const value = Math.max(0.05, Math.min(5, Number(event.target.value))); setFloorBarrierThickness(value); if (selectedFloorBarrier) updateSelectedFloorBarrier({ thicknessM: value }); }} /></label>
          {selectedModelBarrierName && <>
            <span style={{ ...styles.field, color: "#ffb347" }}>Model barrier: {selectedModelBarrierName}</span>
            <button
              style={{ ...styles.button, background: "#54252b", borderColor: "#a7434d" }}
              onClick={deleteSelectedModelBarrier}
            >
              Delete selected model barrier
            </button>
          </>}
          {selectedFloorBarrier && <>
            <span style={{ ...styles.field, color: "#ffb347" }}>Selected floor barrier {(selectedFloorBarrierIndex ?? 0) + 1}</span>
            {(["start", "end"] as const).flatMap((endpoint) =>
              PATH_AXES.map(({ axis, index }) => (
                <label style={styles.field} key={`floor-${endpoint}-${axis}`}>
                  {endpoint} {axis} (m)
                  <input
                    style={styles.input}
                    type="number"
                    step="0.1"
                    value={selectedFloorBarrier[endpoint][index]}
                    onChange={(event) => updateSelectedFloorBarrierPoint(endpoint, index, Number(event.target.value))}
                  />
                </label>
              ))
            )}
            <button style={styles.button} onClick={splitSelectedFloorBarrier} disabled={selectedFloorBarrierLengthM < 0.2}>
              Split selected floor barrier
            </button>
            <button
              style={{ ...styles.button, background: "#54252b", borderColor: "#a7434d" }}
              onClick={deleteSelectedFloorBarrier}
            >
              Delete selected floor barrier
            </button>
          </>}
        </>}
        {mode === "path" && <>
          {selectedPathIndex !== null && pitLane?.centerline[selectedPathIndex] && <>
            <span style={{ ...styles.field, color: "#ffb347" }}>Selected point {selectedPathIndex + 1}</span>
            {PATH_AXES.map(({ axis, index }) => (
              <label style={styles.field} key={axis}>
                {axis} (m)
                <input
                  style={styles.input}
                  type="number"
                  step="0.1"
                  value={pitLane.centerline[selectedPathIndex][index]}
                  onChange={(event) => updateSelectedPathPoint(index, Number(event.target.value))}
                />
              </label>
            ))}
          </>}
          <button style={styles.button} onClick={appendAtEnd} disabled={selectedPathIndex === null}>Append at end</button>
          <button
            style={{ ...styles.button, background: "#54252b", borderColor: "#a7434d" }}
            onClick={clearPathPoints}
            disabled={!pitLane?.centerline.length}
          >
            Clear all pit-lane points
          </button>
        </>}
        <label style={{ ...styles.field, display: "flex", flexDirection: "row", alignItems: "center", gap: 7 }}>
          <input type="checkbox" checked={Array.isArray(pitLane?.wallOpenings)} disabled={!trackData} onChange={(event) => setManualWallCuts(event.target.checked)} />
          Manual wall cuts only
        </label>
        <button style={styles.button} onClick={undo} disabled={!trackData}>Undo</button>
        {hasRestorableDraft && <button style={{ ...styles.button, borderColor: "#2ca763" }} onClick={restoreSavedDraft}>Restore autosaved work</button>}
        <button style={{ ...styles.button, background: "#17633d", borderColor: "#2ca763" }} onClick={save} disabled={!trackData}>Download track JSON</button>
        <span style={{ fontSize: 12, color: busy || draftSaving ? "#ffd66b" : "#91a4b7" }}>{busy ? "Loading GLB…" : trackData ? `${loadedFileName ? `Editing ${loadedFileName} · ` : ""}${pitLane?.centerline.length ?? 0} path points · ${pitLane?.wallOpenings?.length ?? 0} wall cuts · ${pitLane?.wallBarriers?.length ?? 0} vertical · ${pitLane?.floorBarriers?.length ?? 0} floor barriers · ${pitLane?.removedModelBarriers?.length ?? 0} model barriers removed · ${draftStatus}` : ""}</span>
      </div>
      <div style={styles.viewport} ref={viewportRef}>
        {error && <div style={{ ...styles.help, color: "#ff8585" }}>{error}</div>}
        {!error && <div style={styles.help}>
          <b style={{ color: "#31e6ff" }}>Cyan</b> pit path · <b style={{ color: "#ffb347" }}>orange</b> selected waypoint · <b style={{ color: "#ffe45c" }}>yellow</b> stalls · <b style={{ color: "#ff3b49" }}>red</b> barriers · <b style={{ color: "#4bff83" }}>green</b> collision openings.
          Click a path dot to select it; each added point becomes the next continuation anchor, so successive points follow the newest dot. Edit the selected dot&apos;s X/Y/Z coordinates above, or choose <b>Append at end</b> to continue from the route end.                     In <b>Red barrier editor</b>, click a vertical segment or a red model barrier to select it. Edit authored endpoints/height/thickness, split or delete authored segments, or delete the selected model mesh. In <b>Red floor barrier editor</b>, select and resize a horizontal slab, split/delete it, or use <b>Add floor barrier</b> and two model clicks. Model barrier removals are saved in the track JSON and removed from the corresponding wall collision region. Drag with the left button to pan, hold the wheel button and drag to rotate, and scroll to zoom. Wall openings use two clicks. Enable <b>manual wall cuts only</b> before placing cuts to disable inferred wide openings. Export the JSON and replace that circuit&apos;s <code>track_data.json</code>.
        </div>}
      </div>
    </main>
  );
}
