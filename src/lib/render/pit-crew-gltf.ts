import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { createPitCrew, type PitCrew, type PitCrewPhase } from "@/lib/render/pit-crew";
import { createGltfLoader } from "@/lib/render/gltf-loader";
import { withBasePath } from "@/lib/base-path";
import { getTrackData } from "@/lib/track-data";
import type { PitBox } from "@/lib/sim/pit/pit-lane";
import type { CarTelemetry } from "@/types/f1";

const PIT_CREW_URL = "/cars/pit-stop/pit-stop.glb";
// Reject a nearby wall or mismatched box elevation; the lane centreline is the reliable local ground datum.
const PIT_BOX_GROUND_SNAP_M = 0.75;
export const PIT_CREW_APPROACH_REACH_M = 35;
const PIT_CREW_ALIGNMENT_REACH_M = 8;
const PIT_CREW_ANIMATION_START_S = 0.9;
const PIT_CREW_ANIMATION_END_S = 3.1;

interface PitCrewTemplate {
  scene: THREE.Group;
  animation: THREE.AnimationClip;
}

let templatePromise: Promise<PitCrewTemplate> | null = null;
let preloadScheduled = false;
const pitBoxGroundHeights = new WeakMap<object, number>();

export function setPitCrewBoxGroundHeight(box: PitBox, height: number): void {
  if (Number.isFinite(height)) pitBoxGroundHeights.set(box, height);
}

export function pitBoxGroundHeight(box: Pick<PitBox, "y">, laneHeight: number, sampledHeight?: number): number {
  const baseHeight = Number.isFinite(laneHeight) ? laneHeight : box.y;
  if (sampledHeight === undefined || !Number.isFinite(sampledHeight)) return baseHeight;
  return Math.abs(sampledHeight - baseHeight) <= PIT_BOX_GROUND_SNAP_M ? sampledHeight : baseHeight;
}

export function pitCrewApproachProgress(
  pitLane: NonNullable<CarTelemetry["pitLane"]>,
  box: PitBox
): number {
  if (pitLane.phase === "service" || pitLane.atBox) return 1;
  if (pitLane.phase !== "in") return 0;
  const distance = Math.hypot(box.laneM - pitLane.laneM, box.offsetM - pitLane.offsetM);
  const t = THREE.MathUtils.clamp(1 - distance / PIT_CREW_ALIGNMENT_REACH_M, 0, 1);
  return t * t * (3 - 2 * t);
}

export function pitCrewIsOnApproach(
  pitLane: NonNullable<CarTelemetry["pitLane"]>,
  box: PitBox
): boolean {
  if (pitLane.phase !== "in") return false;
  return Math.hypot(box.laneM - pitLane.laneM, box.offsetM - pitLane.offsetM) <= PIT_CREW_APPROACH_REACH_M;
}

export function pitCrewBoxForTelemetry(telemetry: CarTelemetry, opponent: boolean) {
  const boxes = getTrackData().pitLane?.boxes;
  if (!boxes?.length) return null;
  const pitLane = telemetry.pitLane;
  if (opponent && pitLane) {
    return pitCrewBoxForPitLane(pitLane, boxes);
  }
  const requestedIndex = telemetry.pit?.boxIndex ?? 0;
  const index = Number.isFinite(requestedIndex)
    ? THREE.MathUtils.clamp(Math.round(requestedIndex), 0, boxes.length - 1)
    : 0;
  return boxes[index];
}

export function pitCrewBoxForPitLane(
  pitLane: NonNullable<CarTelemetry["pitLane"]>,
  boxes = getTrackData().pitLane?.boxes ?? []
): PitBox | null {
  if (!boxes.length) return null;
  return boxes.reduce((nearest, box) => {
    const distance = Math.hypot(box.laneM - pitLane.laneM, box.offsetM - pitLane.offsetM);
    const nearestDistance = Math.hypot(nearest.laneM - pitLane.laneM, nearest.offsetM - pitLane.offsetM);
    return distance < nearestDistance ? box : nearest;
  });
}

export function anchorPitCrewAtBox(
  crew: THREE.Group,
  parent: THREE.Object3D,
  box: { x: number; y: number; z: number; yawRad: number },
  yawOffset = -Math.PI / 2
): void {
  if (crew.parent !== parent) parent.add(crew);
  crew.position.set(box.x, pitBoxGroundHeights.get(box) ?? box.y, box.z);
  crew.rotation.set(0, box.yawRad + yawOffset, 0);
}

export function hidePitCrewTireProps(model: THREE.Object3D): void {
  model.traverse((object) => {
    if (object.name.startsWith("Pits_TyreOld_") || object.name.startsWith("Pits_TyreNew_")) {
      object.visible = false;
    }
  });
}

export function alignPitCrewFeetToBase(model: THREE.Group): void {
  model.updateWorldMatrix(true, true);
  const feetBounds = new THREE.Box3();
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (mesh.isMesh && /boots/i.test(mesh.name)) {
      const skinnedMesh = mesh as THREE.SkinnedMesh;
      if (skinnedMesh.isSkinnedMesh) skinnedMesh.skeleton.update();
      feetBounds.expandByObject(mesh, true);
    }
  });
  if (feetBounds.isEmpty()) throw new Error("Pit crew model has no boot meshes to align with the pit-box ground");
  model.position.y -= feetBounds.min.y;
  model.updateWorldMatrix(true, true);
}

export function createPitCrewLivery(model: THREE.Group) {
  const clonedMaterials = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const suits = new Set<THREE.MeshStandardMaterial>();
  const kits = new Set<THREE.MeshStandardMaterial>();
  model.traverse((object) => {
    const mesh = object as THREE.Mesh;
    if (!mesh.isMesh) return;
    const isolate = (material: THREE.Material) => {
      if (
        !(material instanceof THREE.MeshStandardMaterial) ||
        (material.name !== "SUITS" && material.name !== "KIT")
      ) return material;
      let copy = clonedMaterials.get(material);
      if (!copy) {
        copy = material.clone();
        copy.map = null;
        copy.needsUpdate = true;
        clonedMaterials.set(material, copy);
        (material.name === "SUITS" ? suits : kits).add(copy);
      }
      return copy;
    };
    mesh.material = Array.isArray(mesh.material)
      ? mesh.material.map(isolate)
      : isolate(mesh.material);
  });
  return {
    setTeamColor(primary: string, accent: string) {
      for (const material of suits) material.color.set(primary);
      for (const material of kits) material.color.set(accent);
    },
    dispose() {
      for (const material of clonedMaterials.values()) material.dispose();
      clonedMaterials.clear();
      suits.clear();
      kits.clear();
    },
  };
}

function loadTemplate(): Promise<PitCrewTemplate> {
  if (!templatePromise) {
    templatePromise = createGltfLoader()
      .loadAsync(withBasePath(PIT_CREW_URL))
      .then((gltf) => {
        const animation = gltf.animations[0];
        if (!animation) throw new Error("Pit crew animation is missing");
        const animatedTracks = animation.tracks.filter((track) => {
          const valueSize = track.getValueSize();
          const values = track.values;
          for (let i = valueSize; i < values.length; i++) {
            if (Math.abs(values[i] - values[i % valueSize]) > 1e-6) return true;
          }
          return false;
        });
        if (!animatedTracks.length) throw new Error("Pit crew animation has no moving tracks");
        return {
          scene: gltf.scene,
          animation: new THREE.AnimationClip(animation.name, animation.duration, animatedTracks),
        };
      })
      .catch((error: unknown) => {
        templatePromise = null;
        throw error;
      });
  }
  return templatePromise;
}

export function preloadPitCrewGltf(): void {
  if (preloadScheduled || templatePromise) return;
  preloadScheduled = true;
  const load = () => {
    void loadTemplate().catch(() => {});
  };
  if (typeof window.requestIdleCallback === "function") {
    window.requestIdleCallback(load, { timeout: 3000 });
  } else {
    window.setTimeout(load, 1000);
  }
}

export function createGltfPitCrew(
  chassisGroup?: THREE.Group,
  initialPrimary = "#182431",
  initialAccent = "#32d4e8",
  options: { animated?: boolean } = {}
): PitCrew {
  if (options.animated === false) {
    const crew = createPitCrew(chassisGroup);
    crew.setTeamColor(initialPrimary, initialAccent);
    return {
      ...crew,
      update: (phase, dtSeconds, serviceProgress) => {
        crew.update(phase, dtSeconds, serviceProgress);
        if (phase === "idle") crew.group.visible = true;
      },
    };
  }

  const group = new THREE.Group();
  group.name = "PIT_CREW";
  group.visible = false;

  const fallback = createPitCrew(chassisGroup);
  group.add(fallback.group);
  let model: THREE.Group | null = null;
  let modelLivery: ReturnType<typeof createPitCrewLivery> | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let action: THREE.AnimationAction | null = null;
  let modelReady = false;
  let disposed = false;
  let primary = initialPrimary;
  let accent = initialAccent;
  let lastPhase: PitCrewPhase = "idle";
  let lastProgress = 0;
  let lastAppliedTime = -Infinity;
  const wheelVisibility = new Map<THREE.Object3D, boolean>();
  let releaseElapsedS = -1;
  let wheelAnchors: readonly THREE.Object3D[] = [];
  let approachProgress = 0;
  let approachElapsedS = 0;
  let repositionWorkers: ((progress: number, elapsedS: number) => void) | null = null;

  const applyTeamColor = () => {
    fallback.setTeamColor(primary, accent);
    modelLivery?.setTeamColor(primary, accent);
  };

  const applyPhase = (phase: PitCrewPhase, serviceProgress?: number, releaseActive = false) => {
    lastPhase = phase;
    lastProgress = Number.isFinite(serviceProgress) ? THREE.MathUtils.clamp(serviceProgress as number, 0, 1) : 0;
    const visible =
      phase === "idle" ||
      phase === "approach" ||
      phase === "box_entry" ||
      phase === "service" ||
      phase === "box_exit" ||
      releaseActive;
    group.visible = visible;
    const servicing = phase === "service";
    for (const [wheel, originalVisible] of wheelVisibility) wheel.visible = servicing ? false : originalVisible;

    if (!modelReady || !mixer || !action) {
      fallback.update(phase, 0, serviceProgress);
      if (phase === "idle") fallback.group.visible = true;
      return;
    }
    hidePitCrewTireProps(model!);
    fallback.updateTireProps?.(servicing, lastProgress);
    const time = phase === "service"
      ? THREE.MathUtils.lerp(PIT_CREW_ANIMATION_START_S, PIT_CREW_ANIMATION_END_S, lastProgress)
      : releaseActive
        ? PIT_CREW_ANIMATION_END_S
        : PIT_CREW_ANIMATION_START_S;
    if (Math.abs(time - lastAppliedTime) >= 1 / 60 || lastAppliedTime < 0) {
      mixer.setTime(time);
      mixer.update(0);
      lastAppliedTime = time;
    }
  };

  const makeWorkerRepositioner = (crewModel: THREE.Group): ((progress: number, elapsedS: number) => void) => {
    interface WorkerMove {
      root: THREE.Object3D;
      home: THREE.Vector3;
      target: THREE.Vector3;
      homeRotation: THREE.Euler;
      footLocal: THREE.Vector3;
      parentFoot: THREE.Vector3;
      gaitPhase: number;
    }
    const workers: WorkerMove[] = [];
    const roots: THREE.Object3D[] = [];
    const boots = new Map<string, THREE.SkinnedMesh[]>();
    crewModel.updateWorldMatrix(true, true);
    group.updateWorldMatrix(true, true);
    crewModel.traverse((object) => {
      if (object.name.endsWith("Bip01_Master")) roots.push(object);
      if (object.name.includes("boots")) {
        const mesh = object as THREE.SkinnedMesh;
        if (!mesh.isSkinnedMesh) return;
        const index = mesh.name.indexOf("boots");
        const prefix = mesh.name.slice(0, index);
        const entries = boots.get(prefix);
        if (entries) entries.push(mesh);
        else boots.set(prefix, [mesh]);
      }
    });
    for (const root of roots) {
      if (!root.name.endsWith("Bip01_Master")) continue;
      const prefix = root.name.slice(0, -"Bip01_Master".length);
      const feet = new THREE.Box3();
      for (const mesh of boots.get(prefix) ?? []) {
        mesh.skeleton.update();
        feet.expandByObject(mesh, true);
      }
      if (feet.isEmpty() || !root.parent) continue;
      const footWorld = feet.getCenter(new THREE.Vector3());
      const footLocal = group.worldToLocal(footWorld.clone());
      const parentFoot = root.parent.worldToLocal(footWorld.clone());
      workers.push({
        root,
        home: root.position.clone(),
        target: root.position.clone(),
        homeRotation: root.rotation.clone(),
        footLocal,
        parentFoot,
        gaitPhase: workers.length * Math.PI * 0.5,
      });
    }

    return (progress, elapsedS) => {
      if (workers.length === 0 || wheelAnchors.length === 0) return;
      group.updateWorldMatrix(true, true);
      const wheels = wheelAnchors.slice(0, 4).map((wheel) => {
        wheel.updateWorldMatrix(true, false);
        return group.worldToLocal(wheel.getWorldPosition(new THREE.Vector3()));
      });
      const centerX = wheels.reduce((sum, wheel) => sum + wheel.x, 0) / wheels.length;
      const centerZ = wheels.reduce((sum, wheel) => sum + wheel.z, 0) / wheels.length;
      const eased = progress * progress * (3 - 2 * progress);
      const gait = Math.sin(Math.PI * progress);
      const modelScale = Math.max(1e-4, Math.abs(crewModel.scale.y));
      for (const worker of workers) {
        const foot = worker.footLocal;
        let nearestWheel = wheels[0];
        let nearestDistanceSq = Infinity;
        for (const wheel of wheels) {
          const dx = foot.x - wheel.x;
          const dz = foot.z - wheel.z;
          const distanceSq = dx * dx + dz * dz;
          if (distanceSq < nearestDistanceSq) {
            nearestDistanceSq = distanceSq;
            nearestWheel = wheel;
          }
        }
        let outwardX = foot.x - nearestWheel.x;
        let outwardZ = foot.z - nearestWheel.z;
        let outwardLength = Math.hypot(outwardX, outwardZ);
        if (outwardLength < 1e-3) {
          outwardX = nearestWheel.x - centerX;
          outwardZ = nearestWheel.z - centerZ;
          outwardLength = Math.hypot(outwardX, outwardZ) || 1;
        }
        const target = new THREE.Vector3(
          nearestWheel.x + (outwardX / outwardLength) * 1.15,
          foot.y,
          nearestWheel.z + (outwardZ / outwardLength) * 1.15
        );
        const targetWorld = group.localToWorld(target.clone());
        const targetParent = worker.root.parent!.worldToLocal(targetWorld);
        worker.target.copy(worker.home).add(targetParent.sub(worker.parentFoot));
        worker.root.position.lerpVectors(worker.home, worker.target, eased);
        worker.root.position.y += (Math.abs(Math.sin(elapsedS * 9 + worker.gaitPhase)) * 0.025 * gait) / modelScale;
        worker.root.rotation.copy(worker.homeRotation);
        worker.root.rotation.z += Math.sin(elapsedS * 9 + worker.gaitPhase) * 0.045 * gait;
      }
    };
  };

  void loadTemplate()
    .then((template) => {
      if (disposed) return;
      model = cloneSkinned(template.scene) as THREE.Group;
      model.name = "PIT_CREW_GLTF";
      model.scale.setScalar(0.01);
      alignPitCrewFeetToBase(model);
      modelLivery = createPitCrewLivery(model);
      group.add(model);
      mixer = new THREE.AnimationMixer(model);
      action = mixer.clipAction(template.animation);
      action.play();
      modelReady = true;
      repositionWorkers = makeWorkerRepositioner(model);
      repositionWorkers(approachProgress, approachElapsedS);
      fallback.setPropsOnly?.();
      applyTeamColor();
      applyPhase(lastPhase, lastProgress, releaseElapsedS >= 0);
    })
    .catch((error: unknown) => {
      if (!disposed) console.warn("Animated pit crew model failed to load; using the procedural crew.", error);
    });

  return {
    group,
    setWheels: (wheels) => {
      wheelAnchors = [...wheels];
      wheelVisibility.clear();
      for (const wheel of wheels) wheelVisibility.set(wheel, wheel.visible);
      fallback.setWheels(wheels);
    },
    setApproachProgress: (progress, dtSeconds) => {
      approachProgress = Number.isFinite(progress) ? THREE.MathUtils.clamp(progress, 0, 1) : 0;
      if (approachProgress > 0 && approachProgress < 1) approachElapsedS += Math.max(0, dtSeconds);
      repositionWorkers?.(approachProgress, approachElapsedS);
    },
    setTeamColor: (nextPrimary, nextAccent) => {
      primary = nextPrimary;
      accent = nextAccent ?? nextPrimary;
      applyTeamColor();
    },
    update: (phase, dtSeconds, serviceProgress) => {
      const dt = Number.isFinite(dtSeconds) ? Math.min(0.1, Math.max(0, dtSeconds)) : 0;
      if (phase === "service" && lastPhase !== "service") releaseElapsedS = -1;
      else if (phase !== "service" && lastPhase === "service") releaseElapsedS = 0;
      else if (releaseElapsedS >= 0) releaseElapsedS += dt;
      if (releaseElapsedS >= 0.38) releaseElapsedS = -1;
      lastPhase = phase;
      lastProgress = Number.isFinite(serviceProgress) ? THREE.MathUtils.clamp(serviceProgress as number, 0, 1) : 0;
      if (modelReady) applyPhase(phase, serviceProgress, releaseElapsedS >= 0);
      else fallback.update(phase, dtSeconds, serviceProgress);
    },
    dispose: () => {
      disposed = true;
      action?.stop();
      mixer?.stopAllAction();
      fallback.dispose();
      modelLivery?.dispose();
      model?.removeFromParent();
      for (const [wheel, originalVisible] of wheelVisibility) wheel.visible = originalVisible;
      group.removeFromParent();
    },
  };
}
