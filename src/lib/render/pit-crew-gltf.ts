import * as THREE from "three";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";
import { createPitCrew, type PitCrew, type PitCrewPhase } from "@/lib/render/pit-crew";
import { createGltfLoader } from "@/lib/render/gltf-loader";
import { withBasePath } from "@/lib/base-path";

const PIT_CREW_URL = "/cars/pit-stop/pit-stop.glb";
const ANIMATION_DURATION_S = 4;

interface PitCrewTemplate {
  scene: THREE.Group;
  animation: THREE.AnimationClip;
}

let templatePromise: Promise<PitCrewTemplate> | null = null;

function loadTemplate(): Promise<PitCrewTemplate> {
  if (!templatePromise) {
    templatePromise = createGltfLoader()
      .loadAsync(withBasePath(PIT_CREW_URL))
      .then((gltf) => {
        const animation = gltf.animations[0];
        if (!animation) throw new Error("Pit crew animation is missing");
        return { scene: gltf.scene, animation };
      })
      .catch((error: unknown) => {
        templatePromise = null;
        throw error;
      });
  }
  return templatePromise;
}

export function preloadPitCrewGltf(): void {
  void loadTemplate().catch(() => {});
}

export function createGltfPitCrew(
  chassisGroup?: THREE.Group,
  initialPrimary = "#182431",
  initialAccent = "#32d4e8"
): PitCrew {
  const group = new THREE.Group();
  group.name = "PIT_CREW";
  group.visible = false;

  const fallback = createPitCrew(chassisGroup);
  group.add(fallback.group);
  let model: THREE.Group | null = null;
  let mixer: THREE.AnimationMixer | null = null;
  let action: THREE.AnimationAction | null = null;
  let modelReady = false;
  let disposed = false;
  let primary = initialPrimary;
  let accent = initialAccent;
  let lastPhase: PitCrewPhase = "idle";
  let lastProgress = 0;
  const wheelVisibility = new Map<THREE.Object3D, boolean>();
  let releaseElapsedS = -1;

  const applyTeamColor = () => {
    fallback.setTeamColor(primary, accent);
    if (!model) return;
    model.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        if (material.name === "SUITS") material.color.set(primary);
        if (material.name === "KIT") material.color.set(accent);
      }
    });
  };

  const applyPhase = (phase: PitCrewPhase, serviceProgress?: number, releaseActive = false) => {
    lastPhase = phase;
    lastProgress = Number.isFinite(serviceProgress) ? THREE.MathUtils.clamp(serviceProgress as number, 0, 1) : 0;
    const visible =
      phase === "lane" ||
      phase === "box_entry" ||
      phase === "service" ||
      phase === "box_exit" ||
      releaseActive;
    group.visible = visible;
    const servicing = phase === "service";
    if (chassisGroup) chassisGroup.visible = !servicing;
    for (const [wheel, originalVisible] of wheelVisibility) wheel.visible = servicing ? false : originalVisible;

    if (!modelReady || !mixer || !action) {
      fallback.update(phase, 0, serviceProgress);
      return;
    }
    const time =
      phase === "service"
        ? lastProgress * ANIMATION_DURATION_S
        : phase === "lane" || phase === "box_entry"
          ? 0
          : ANIMATION_DURATION_S;
    mixer.setTime(time);
    mixer.update(0);
  };

  void loadTemplate()
    .then((template) => {
      if (disposed) return;
      model = cloneSkinned(template.scene) as THREE.Group;
      model.name = "PIT_CREW_GLTF";
      model.scale.setScalar(0.01);
      group.add(model);
      mixer = new THREE.AnimationMixer(model);
      action = mixer.clipAction(template.animation);
      action.play();
      modelReady = true;
      fallback.dispose();
      applyTeamColor();
      applyPhase(lastPhase, lastProgress, releaseElapsedS >= 0);
    })
    .catch((error: unknown) => {
      if (!disposed) console.warn("Animated pit crew model failed to load; using the procedural crew.", error);
    });

  return {
    group,
    setWheels: (wheels) => {
      wheelVisibility.clear();
      for (const wheel of wheels) wheelVisibility.set(wheel, wheel.visible);
      fallback.setWheels(wheels);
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
      model?.removeFromParent();
      if (chassisGroup) chassisGroup.visible = true;
      for (const [wheel, originalVisible] of wheelVisibility) wheel.visible = originalVisible;
      group.removeFromParent();
    },
  };
}
