/**
 * Browser half of `npm run car-thumbs` (scripts/cars/render-car-thumbs.ts bundles and serves it). Builds one car exactly as
 * the drive session does (drive-session.ts `createCarRig`: a ported car's GLB, the GT3 rig, or the 2026 prototype),
 * lights it in a neutral studio, frames a front three-quarter view and exposes `window.__thumbApi` so the runner can
 * load each car GLB once and snap its default picture plus every livery or mod skin in place.
 *
 *   /__thumbs/?car=<CarId>
 */
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import { carById, portedSkinFor, type CarId } from "@/lib/cars/car-registry";
import { LIVERY_SLOTS, liveryTexels } from "@/f1/rb22.mjs";
import { vehicleModelSpec } from "@/lib/cars/vehicle-models";
import { createF1Car2026, type SimCarRig } from "@/lib/car-builder-2026";
import { LC25_MODEL_URL, LC26_MODEL_URL } from "@/lib/lc26-car-model";

import { createRB22CarRig, loadCachedRB22, rb22ModelUrlForQuality } from "@/lib/rb22-car-rig";
import { createGt3CarRig, gt3RigCameraAnchors } from "@/lib/gt3-car-model";
import { clearSkinTextureCache, createPortedCarRig } from "@/lib/ported-car-model";
import { staticFloorOf } from "@/lib/render/body-floor";
import { DRIVER_HEAD_LAYER } from "@/lib/render/layers";
import { DEFAULT_TRACK_ID, getActiveTrackSource, LIVERIES, setActiveTrack, type RawTrackJson } from "@/lib/track-data";
import type { CarTelemetry } from "@/types/f1";

export interface ThumbRenderApi {
  snap: () => Promise<string>;
  snapLivery: (liveryId: string) => Promise<string>;
  snapSkin: (skinId: string | null) => Promise<string>;
  snapTcam: (driverHelmetModelUrl?: string | null, headMotion?: number) => Promise<string>;
  inspectDriverHelmet: () => {
    mountBone: string | null;
    fitPosition: number[] | null;
    fitScale: number[] | null;
    headMotionErrorMm: number | null;
    parts: Array<{ name: string; material: string; vertices: number; visible: boolean }>;
  };
  inspectPaint: () => Array<{ mesh: string; material: string; texture: string | null; width: number | null; height: number | null }>;
  inspectLiverySlots: () => Promise<Array<{ role: string | number; texels: number }>>;
  snapshotPaintMap: () => string | null;
  dispose: () => Promise<void>;
}

declare global {
  interface Window {
    __thumb?: string;
    __thumbReady?: boolean;
    __thumbApi?: ThumbRenderApi;
    __thumbError?: string;
  }
}

const WIDTH = 960;
const HEIGHT = 540;
/** How long a model may take to load before the car is given up on */
const LOAD_TIMEOUT_MS = 90_000;

function buildRig(id: CarId): SimCarRig {
  const def = carById(id);
  const model = vehicleModelSpec(def.physics);
  const livery = LIVERIES[0];
  const rig = def.id === "hyper-rb22"
    ? createRB22CarRig(
        model.rigConfig.chassis,
        livery,
        "car",
        null,
        process.env.CAR_THUMBS_RB22_QUALITY === "low" ? "low" : "high",
      )
    : def.modelUrl
    ? createPortedCarRig({
        url: def.modelUrl,
        chassis: model.rigConfig.chassis,
        steerLockDeg: 15,
        floor: staticFloorOf(model.rigConfig),
        cameraAnchors: model.gt3Cockpit ? gt3RigCameraAnchors : undefined,
        pirelliSidewall: def.classId === "f1" && def.year >= 2018,
      })
    : model.gt3Cockpit
      ? createGt3CarRig()
      : createF1Car2026(
          livery,
          "soft",
          def.physics === "lc25" ? LC25_MODEL_URL : LC26_MODEL_URL,
          def.physics === "lc25" ? { chassis: model.rigConfig.chassis } : undefined
        );
  rig.setLivery(livery);
  rig.setTireCompound("soft");
  return rig;
}

/** The car's model has replaced its placeholder: the 2026 body, or a loaded GLB (which brings its camera anchors) */
const loaded = (rig: SimCarRig) => Boolean(rig.getLc26Body() || rig.getCameraAnchors());

async function main(): Promise<void> {
  const id = new URLSearchParams(location.search).get("car") as CarId | null;
  if (!id) throw new Error("no ?car=");
  const def = carById(id);

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(WIDTH, HEIGHT);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.setClearColor(0x000000, 0);
  document.body.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
  const key = new THREE.DirectionalLight(0xffffff, 2.2);
  key.position.set(-4, 7, 5);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xcfe8ff, 1.1);
  rim.position.set(5, 3, -6);
  scene.add(rim);

  const rig = buildRig(id);
  scene.add(rig.root);

  const started = performance.now();
  while (!loaded(rig)) {
    if (performance.now() - started > LOAD_TIMEOUT_MS) throw new Error(`${id}: model did not load`);
    await new Promise((r) => setTimeout(r, 100));
  }

  // Frame the car from its front three-quarter: the nose points toward +Z on every rig (the sharp trim crops the margin)
  rig.root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(rig.root);
  const size = box.getSize(new THREE.Vector3());
  const centre = box.getCenter(new THREE.Vector3());
  const radius = Math.max(size.x, size.z) * 0.5;
  const camera = new THREE.PerspectiveCamera(28, WIDTH / HEIGHT, 0.05, 200);
  const view = new THREE.Vector3(-0.66, 0.32, 0.68).normalize();
  const fit = (radius / Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5))) * 0.8;
  camera.position.copy(centre).addScaledVector(view, fit);
  camera.lookAt(centre.x, centre.y - size.y * 0.08, centre.z);

  const renderFrames = async (count: number) => {
    for (let i = 0; i < count; i++) {
      renderer.render(scene, camera);
      await new Promise((r) => requestAnimationFrame(r));
    }
    renderer.render(scene, camera);
    renderer.getContext().finish();
  };

  // Initial textures (GLB maps, tyres) decode asynchronously after the model lands: warm up before snapping
  await renderFrames(60);

  const snap = async (): Promise<string> => {
    await renderFrames(2);
    return renderer.domElement.toDataURL("image/png");
  };

  const snapLivery = async (liveryId: string): Promise<string> => {
    const livery = LIVERIES.find((l) => l.id === liveryId);
    if (!livery) throw new Error(`${id}: unknown livery ${liveryId}`);
    rig.setLivery(livery);
    await renderFrames(3);
    return renderer.domElement.toDataURL("image/png");
  };

  const snapSkin = async (skinId: string | null): Promise<string> => {
    const skins = def.skins;
    if (!skins?.length) return snap();
    const skin = skinId ? skins.find((s) => s.id === skinId) : skins[0];
    if (skinId && !skin) throw new Error(`${id}: unknown skin ${skinId}`);
    const ported = portedSkinFor(def.id, skin);
    // Reset to the GLB's own maps first and dispose prior skin textures so multi-skin batches keep VRAM flat
    await rig.setSkin?.(null);
    await clearSkinTextureCache();
    if (ported) await rig.setSkin?.(ported);
    await renderFrames(4);
    return renderer.domElement.toDataURL("image/png");
  };

  let headMotionErrorMm: number | null = null;

  const snapTcam = async (driverHelmetModelUrl: string | null = null, headMotion = 0): Promise<string> => {
    const anchor = rig.getCameraAnchors()?.tcam;
    if (!anchor) throw new Error(`${id}: T-Cam anchor has not loaded`);
    await rig.setDriverHelmet?.(driverHelmetModelUrl);
    if (!getActiveTrackSource().id) {
      const response = await fetch(`/tracks/${DEFAULT_TRACK_ID}/track_data.json`);
      if (!response.ok) throw new Error(`Preview circuit failed to load (${response.status})`);
      setActiveTrack(DEFAULT_TRACK_ID, await response.json() as RawTrackJson);
    }
    // Exercise the same head animation used while driving at a fixed cornering and braking input.
    const pose = {
      steering: headMotion, longitudinalG: -headMotion * 2, lateralG: headMotion * 3,
      speedMs: Math.abs(headMotion) * 70, speedKmh: Math.abs(headMotion) * 252,
      gear: 1, rpm: 8500, activeAeroMode: "Z_MODE", tireWearPct: [0, 0, 0, 0],
      tireTempsC: [90, 90, 90, 90], currentLapTimeMs: 0,
    } as unknown as CarTelemetry;
    const head = rig.helmetGroup.getObjectByName("F1_2_M_Head_0") as THREE.SkinnedMesh | undefined;
    const fitted = rig.helmetGroup.getObjectByName("MAX_VERSTAPPEN_HELMET_FIT");
    const neutral = { ...pose, steering: 0, longitudinalG: 0, lateralG: 0, speedMs: 0, speedKmh: 0 };
    rig.updateFromTelemetry(neutral, 0, 0, 0, 1 / 60);
    rig.root.updateMatrixWorld(true);
    const samples: Array<{ vertex: number; world: THREE.Vector3 }> = [];
    const restHelmet = fitted?.matrixWorld.clone().invert();
    if (head?.isSkinnedMesh && fitted && restHelmet) {
      const positions = head.geometry.getAttribute("position");
      head.geometry.computeBoundingBox();
      const box = head.geometry.boundingBox!;
      const top = THREE.MathUtils.lerp(box.min.y, box.max.y, 0.65);
      for (let i = 0; i < positions.count; i += Math.max(1, Math.floor(positions.count / 128))) {
        if (positions.getY(i) < top) continue;
        samples.push({ vertex: i, world: head.getVertexPosition(i, new THREE.Vector3()).applyMatrix4(head.matrixWorld) });
      }
    }
    rig.updateFromTelemetry(pose, 0, 0, 0, 1 / 60);
    rig.root.updateMatrixWorld(true);
    headMotionErrorMm = null;
    if (head && fitted && restHelmet && samples.length) {
      const helmetDelta = fitted.matrixWorld.clone().multiply(restHelmet);
      const actual = new THREE.Vector3();
      const predicted = new THREE.Vector3();
      const squaredError = samples.reduce((total, sample) => {
        head.getVertexPosition(sample.vertex, actual).applyMatrix4(head.matrixWorld);
        predicted.copy(sample.world).applyMatrix4(helmetDelta);
        return total + actual.distanceToSquared(predicted);
      }, 0);
      headMotionErrorMm = Math.sqrt(squaredError / samples.length) * 1000;
    }
    await renderFrames(3);
    const previousPosition = camera.position.clone();
    const previousQuaternion = camera.quaternion.clone();
    const previousFov = camera.fov;
    const previousLayerMask = camera.layers.mask;
    rig.root.updateMatrixWorld(true);
    camera.position.copy(anchor.pos).applyMatrix4(rig.chassisGroup.matrixWorld);
    camera.quaternion.copy(rig.chassisGroup.getWorldQuaternion(new THREE.Quaternion()));
    camera.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI));
    camera.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), anchor.pitchRad));
    camera.fov = anchor.fovDeg;
    camera.layers.enable(DRIVER_HEAD_LAYER);
    camera.updateProjectionMatrix();
    await renderFrames(3);
    const image = renderer.domElement.toDataURL("image/png");
    camera.position.copy(previousPosition);
    camera.quaternion.copy(previousQuaternion);
    camera.fov = previousFov;
    camera.layers.mask = previousLayerMask;
    camera.updateProjectionMatrix();
    return image;
  };

  const inspectDriverHelmet = () => {
    const meshes: THREE.Mesh[] = [];
    const stock = rig.helmetGroup.getObjectByName("F1_6_M_Helmet_0") as THREE.Mesh | undefined;
    if (stock?.isMesh) meshes.push(stock);
    const fitted = rig.helmetGroup.getObjectByName("MAX_VERSTAPPEN_HELMET_FIT") as THREE.Group | undefined;
    fitted?.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (mesh.isMesh) meshes.push(mesh);
    });
    return {
      mountBone: fitted?.parent?.name ?? null,
      fitPosition: fitted?.position.toArray() ?? null,
      fitScale: fitted?.scale.toArray() ?? null,
      headMotionErrorMm,
      parts: meshes.map((mesh) => {
        const material = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
        return {
          name: mesh.name,
          material: material?.type ?? "none",
          vertices: mesh.geometry.getAttribute("position")?.count ?? 0,
          visible: mesh.visible,
        };
      }),
    };
  };

  const inspectPaint = () => {
    const paint: Array<{ mesh: string; material: string; texture: string | null; width: number | null; height: number | null }> = [];
    rig.root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!material.name.startsWith("redbull_paint")) continue;
        const texture = (material as THREE.MeshStandardMaterial).map;
        const image = texture?.image as { width?: number; height?: number } | undefined;
        paint.push({
          mesh: mesh.name,
          material: material.name,
          texture: image ? image.constructor?.name ?? "image" : null,
          width: image?.width ?? null,
          height: image?.height ?? null,
        });
      }
    });
    return paint;
  };

  const inspectLiverySlots = async () => {
    if (id !== "hyper-rb22") return [];
    const template = await loadCachedRB22(rb22ModelUrlForQuality("high"));
    const texels = liveryTexels(template);
    return LIVERY_SLOTS.map((slot, index) => ({ role: slot.role, texels: texels[index]?.idx.length ?? 0 }));
  };

  const snapshotPaintMap = (): string | null => {
    let result: string | null = null;
    rig.root.traverse((object) => {
      if (result) return;
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      const material = materials.find((item) => item.name.startsWith("redbull_paint")) as THREE.MeshStandardMaterial | undefined;
      const canvas = material?.map?.image;
      if (canvas instanceof HTMLCanvasElement) result = canvas.toDataURL("image/png");
    });
    return result;
  };

  const dispose = async (): Promise<void> => {
    await rig.setSkin?.(null);
    await clearSkinTextureCache();
    rig.dispose();
    scene.environment?.dispose();
    pmrem.dispose();
    renderer.renderLists.dispose();
    renderer.dispose();
    renderer.forceContextLoss();
  };

  window.__thumbApi = { snap, snapLivery, snapSkin, snapTcam, inspectDriverHelmet, inspectPaint, inspectLiverySlots, snapshotPaintMap, dispose };
  window.__thumb = renderer.domElement.toDataURL("image/png");
  window.__thumbReady = true;
}

main().catch((err: unknown) => {
  window.__thumbError = err instanceof Error ? err.message : String(err);
});
