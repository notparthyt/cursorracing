import * as THREE from "three";
import {
  buildRB22Car,
  createRB22LiveryMaps,
  prepareRB22Template,
  RB22_LOD1_OPTIMIZED_URL,
  RB22_LOD1_URL,
  RB22_URL,
  STEERING_RATIO,
} from "@/f1/rb22.mjs";
import type { Lc26ModelInstance } from "@/lib/lc26-car-model";
import type { PortedSkin, SimCarRig } from "@/lib/car-builder-2026";
import { cornerRoadHeight, wheelVisualRotationRad, type RigCorner, type WheelSeating } from "@/lib/render/corner-rig";
import { moveToDriverHeadLayer } from "@/lib/render/layers";
import { SteeringWheelDisplay } from "@/lib/render/steering-display";
import {
  anchorPitCrewAtBox,
  createGltfPitCrew,
  pitCrewBoxForTelemetry,
  pitCrewIsOnApproach,
} from "@/lib/render/pit-crew-gltf";
import type { PitCrew } from "@/lib/render/pit-crew";
import { disposeTree } from "@/lib/render/dispose-tree";
import { revLedBand, revLeds, revRangeFor } from "@/lib/sim/rev-range";
import { getTrackData } from "@/lib/track-data";
import { assetProgress, type AssetTaskId } from "@/lib/loading/asset-progress";
import { withBasePath } from "@/lib/base-path";
import type { CarTelemetry, LiveryConfig, TireCompound } from "@/types/f1";

import { createGltfLoader } from "@/lib/render/gltf-loader";
import { repairRB22TextureBindings } from "@/lib/render/rb22-texture-bindings";
import { PHONE_CAR_TEXTURE_BUDGET } from "@/lib/render/gltf-texture-budget";
import { createRB22ImpactDeformation } from "@/lib/render/rb22-impact-deformation";
import { createCrashDebris } from "@/lib/render/crash-debris";
import type { CrashVisualFrame } from './sim/crash-record';

const DRIVER_HEAD_MESH_NAMES = new Set([
  "F1_1_M_Eyes_0",
  "F1_2_M_Head_0",
  "F1_4_M_Plate_Carrier_0",
  "F1_6_M_Helmet_0",
  "Glass_M_Glass_0",
]);

/** Follow the rigid motion of the upper head's skin weights while keeping the helmet shell rigid. */
function createHelmetHeadFollower(head: THREE.SkinnedMesh) {
  const positions = head.geometry.getAttribute("position");
  const indices = head.geometry.getAttribute("skinIndex");
  const weights = head.geometry.getAttribute("skinWeight");
  if (!positions || !indices || !weights || positions.count !== weights.count) return null;
  head.geometry.computeBoundingBox();
  const box = head.geometry.boundingBox;
  if (!box) return null;
  const upperHeadY = THREE.MathUtils.lerp(box.min.y, box.max.y, 0.65);
  const totals = new Float64Array(head.skeleton.bones.length);
  for (let vertex = 0; vertex < positions.count; vertex++) {
    if (positions.getY(vertex) < upperHeadY) continue;
    for (let component = 0; component < 4; component++) {
      const bone = indices.getComponent(vertex, component);
      if (bone < totals.length) totals[bone] += weights.getComponent(vertex, component);
    }
  }
  const sum = totals.reduce((a, b) => a + b, 0);
  if (sum <= 0 || !head.parent) return null;
  const influences = Array.from(totals, (weight, bone) => ({ bone, weight: weight / sum })).filter((x) => x.weight > 0);
  const inverseWorld = new THREE.Matrix4();
  const boneMatrix = new THREE.Matrix4();
  const skinMatrix = new THREE.Matrix4();
  const delta = new THREE.Matrix4();
  const skinAtPose = () => {
    head.updateWorldMatrix(true, false);
    inverseWorld.copy(head.matrixWorld).invert();
    skinMatrix.elements.fill(0);
    for (const { bone, weight } of influences) {
      const joint = head.skeleton.bones[bone];
      joint.updateWorldMatrix(true, false);
      boneMatrix.copy(joint.matrixWorld).multiply(head.skeleton.boneInverses[bone]).multiply(head.bindMatrix);
      const target = skinMatrix.elements;
      const source = boneMatrix.elements;
      for (let i = 0; i < 16; i++) target[i] += source[i] * weight;
    }
    skinMatrix.premultiply(inverseWorld);
    return skinMatrix;
  };
  const restInverse = skinAtPose().clone().invert();
  return {
    head,
    pose: (helmet: THREE.Group, restFit: THREE.Matrix4) => {
      delta.copy(skinAtPose()).multiply(restInverse);
      helmet.matrix.copy(head.matrix).multiply(delta).multiply(restFit);
      helmet.matrixWorldNeedsUpdate = true;
    },
  };
}

// Offsets are metres in car space: +X left, +Y up, +Z forward.
const RB22_CAMERA_TUNING = {
  cockpit: { offset: new THREE.Vector3(0, 0, 0), pitchDeg: 0, fovDeg: 58 },
  tcam: { offset: new THREE.Vector3(0.12, 0.1, -0.25), pitchDeg: -20, fovDeg: 60 },
};

interface RB22Chassis {
  wheelbase: number;
  frontWeightFraction: number;
  maxRoadWheelDeg: number;
}

interface RB22Corner {
  wheel: Awaited<ReturnType<typeof buildRB22Car>>["wheels"][number];
  seat: RigCorner;
}

type RB22GestureVisual = Awaited<ReturnType<typeof buildRB22Car>> & {
  triggerDriverGesture: (gesture: "shiftUp" | "shiftDown" | "x" | "b") => void;
  updateDriverGesture: (dtSeconds: number) => void;
};

const SHIFT_LED_COLORS = {
  green: 0x22ff55,
  yellow: 0xffd21f,
  red: 0xff2b2b,
  shift: 0x2f7bff,
} as const;

export type RB22ModelQuality = "low" | "medium" | "high";

export function rb22ModelUrlForQuality(quality: RB22ModelQuality): string {
  return quality === "low"
    ? RB22_LOD1_OPTIMIZED_URL
    : quality === "medium"
      ? RB22_LOD1_URL
      : RB22_URL;
}

const templateLoads = new Map<string, Promise<THREE.Group>>();
const skinTextureCache = new Map<string, Promise<THREE.Texture>>();
const skinAliases: Record<string, string> = JSON.parse(process.env.NEXT_PUBLIC_RB22_SKIN_ALIASES || "{}");

const RB22_PROCEDURAL_LIVERIES: Record<string, { teamLabel: string; paint: number; accent: number; secondary: number; index: number; japan?: boolean }> = {
  "rb22-alpine": { teamLabel: "BWT ALPINE", paint: 0x0755a5, accent: 0xf2f4f7, secondary: 0xed65a5, index: 10 },
  "rb22-alphatauri": { teamLabel: "ALPHATAURI", paint: 0x15243a, accent: 0xf1f2f3, secondary: 0xc62335, index: 11 },
  "rb22-alfa-romeo": { teamLabel: "ALFA ROMEO", paint: 0x9f1d35, accent: 0xeeeeec, secondary: 0x17191b, index: 12 },
  "rb22-racing-bulls": { teamLabel: "RACING BULLS", paint: 0x17233f, accent: 0x87baff, secondary: 0xe32962, index: 13 },
  "rb22-japan": { teamLabel: "ORACLE", paint: 0xf1f0eb, accent: 0xd81722, secondary: 0x111319, index: 0, japan: true },
};

function loadSkinTexture(path: string): Promise<THREE.Texture> {
  const url = skinAliases[path] ?? path;
  let texture = skinTextureCache.get(url);
  if (!texture) {
    texture = new THREE.TextureLoader().loadAsync(withBasePath(url)).then((loaded) => {
      loaded.flipY = false;
      loaded.colorSpace = THREE.SRGBColorSpace;
      loaded.wrapS = THREE.RepeatWrapping;
      loaded.wrapT = THREE.RepeatWrapping;
      loaded.needsUpdate = true;
      return loaded;
    }).catch((error: unknown) => {
      skinTextureCache.delete(url);
      throw error;
    });
    skinTextureCache.set(url, texture);
  }
  return texture;
}

export function loadCachedRB22(url: string): Promise<THREE.Group> {
  const source = withBasePath(url);
  let load = templateLoads.get(source);
  if (!load) {
    const embeddedTextureBudget = url === RB22_URL ? undefined : PHONE_CAR_TEXTURE_BUDGET;
    const loader = createGltfLoader({ embeddedTextureBudget });
    if (url === RB22_URL || url === RB22_LOD1_URL) {
      loader.register(parser => ({
        name: "CURSORRACING_rb22_texture_bindings",
        beforeRoot: () => { repairRB22TextureBindings(parser.json); return null; },
      }));
    }
    load = loader.loadAsync(source).then(prepareRB22Template).catch((error: unknown) => {
      templateLoads.delete(source);
      throw error;
    });
    templateLoads.set(source, load);
  }
  return load;
}

function cameraAnchor(pos: THREE.Vector3, pitchDeg: number, fovDeg: number): Lc26ModelInstance["cameraAnchors"]["cockpit"] {
  return { pos, pitchRad: THREE.MathUtils.degToRad(pitchDeg), fovDeg };
}

export function createRB22CarRig(
  chassis: RB22Chassis,
  initialLivery: LiveryConfig,
  assetTask: AssetTaskId = "car",
  initialSkin?: PortedSkin | null,
  modelQuality: RB22ModelQuality = "high",
  initialDriverHelmetUrl: string | null = null,
): SimCarRig {
  const root = new THREE.Group();
  root.name = "RB22_RIG";
  const modelOrientation = new THREE.Group();
  modelOrientation.rotation.y = -Math.PI / 2;
  root.add(modelOrientation);
  const chassisGroup = new THREE.Group();
  chassisGroup.name = "RB22_SPRUNG_BODY";
  root.add(chassisGroup);
  const helmetGroup = new THREE.Group();
  helmetGroup.name = "RB22_DRIVER";
  chassisGroup.add(helmetGroup);

  const maxRoadWheelRad = THREE.MathUtils.degToRad(chassis.maxRoadWheelDeg);
  let livery = initialLivery;
  let skin = initialSkin;
  let skinManaged = initialSkin != null;
  let skinRequest = 0;
  let driverHelmetUrl = initialDriverHelmetUrl;
  let driverHelmetRequest = 0;
  let driverHelmetMesh: THREE.Mesh | null = null;
  let driverHelmetCustom: THREE.Group | null = null;
  const driverHeadOriginalVisibility = new Map<THREE.Object3D, boolean>();
  let driverHelmetMount: {
    follower: NonNullable<ReturnType<typeof createHelmetHeadFollower>>;
    referenceToHead: THREE.Matrix4;
    bounds: THREE.Box3;
  } | null = null;
  let driverHelmetRestFit: THREE.Matrix4 | null = null;
  let modelTemplate: THREE.Group | undefined;
  let compound: TireCompound = "medium";
  let visual: RB22GestureVisual | null = null;
  let impactDeformation: ReturnType<typeof createRB22ImpactDeformation> | null = null;
  let crashDebris: ReturnType<typeof createCrashDebris> | null = null;
  let wheelDisplay: SteeringWheelDisplay | null = null;
  let armSteeringAngle = Number.NaN;
  let elapsedSeconds = 0;
  let lastDriverGestureAtSeconds = -Infinity;
  let lastGear: number | null = null;
  let corners: RB22Corner[] = [];
  let cameraAnchors: Lc26ModelInstance["cameraAnchors"] | null = null;
  let pitCrew: PitCrew | null = null;
  let disposed = false;

  const applyLivery = (next: LiveryConfig) => {
    if (!visual || skinManaged) return;
    const accent = new THREE.Color(next.accent);
    visual.group.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh) return;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      for (const material of materials) {
        if (!(material instanceof THREE.MeshStandardMaterial)) continue;
        if (material.name.startsWith("redbull_color")) material.color.copy(accent);
      }
    });
  };

  const applySkin = async (next: PortedSkin | null): Promise<void> => {
    const request = ++skinRequest;
    if (!visual) return;
    const generatedStyle = next?.procedural === "cursor"
      ? { teamLabel: "Cursor", paint: 0x122236, accent: 0x39e0ae, secondary: 0xffce43, index: 8 }
      : next?.procedural === "notparthyt"
        ? { teamLabel: "notparthyt", paint: 0x682299, accent: 0xffce43, secondary: 0x39e0ae, index: 9 }
        : next?.procedural ? RB22_PROCEDURAL_LIVERIES[next.procedural] : undefined;
    if (modelTemplate && generatedStyle) {
      const style = { ...generatedStyle, index: next?.numberIndex ?? generatedStyle.index };
      visual.setCustomLivery(createRB22LiveryMaps(modelTemplate, style));
      visual.setOriginalLivery(false);
      return;
    }
    if (next?.baseUrl && next.files?.includes("paint.png") && next.files.includes("decals.png")) {
      try {
        const [paint, decals] = await Promise.all([
          loadSkinTexture(`${next.baseUrl}/paint.png`),
          loadSkinTexture(`${next.baseUrl}/decals.png`),
        ]);
        if (request !== skinRequest || !visual) return;
        visual.setCustomLivery({ paint, decals, accent: 0xffffff });
        visual.setOriginalLivery(false);
      } catch (error) {
        if (request !== skinRequest || !visual) return;
        visual.setCustomLivery(null);
        visual.setOriginalLivery(true);
        skinManaged = false;
        applyLivery(livery);
        console.warn("RB22 livery textures failed to load; restored model paint", error);
      }
      return;
    }
    visual.setCustomLivery(null);
    visual.setOriginalLivery(true);
    applyLivery(livery);
  };

  const applyDriverHelmet = async (nextUrl: string | null): Promise<void> => {
    if (assetTask !== "car") return;
    const request = ++driverHelmetRequest;
    if (!driverHelmetMesh) {
      const candidate = helmetGroup.getObjectByName("F1_6_M_Helmet_0");
      if (!(candidate instanceof THREE.Mesh)) {
        driverHelmetMesh = null;
        return;
      }
      driverHelmetMesh = candidate;
    }
    const helmetMesh = driverHelmetMesh;
    if (!helmetMesh) return;
    if (!nextUrl) {
      if (driverHelmetCustom) {
        driverHelmetCustom.removeFromParent();
        disposeTree(driverHelmetCustom);
        driverHelmetCustom = null;
      }
      driverHelmetRestFit = null;
      for (const [part, visible] of driverHeadOriginalVisibility) part.visible = visible;
      driverHeadOriginalVisibility.clear();
      return;
    }
    let source: THREE.Group | null = null;
    let fitted: THREE.Group | null = null;
    try {
      const gltf = await createGltfLoader().loadAsync(withBasePath(nextUrl));
      source = gltf.scene;
      if (disposed || request !== driverHelmetRequest) {
        disposeTree(source);
        source = null;
        return;
      }
      if (!driverHelmetMount) throw new Error("RB22 helmet has no usable animated head mount");
      const { follower, referenceToHead, bounds: helmetTarget } = driverHelmetMount;

      // The supplied Max helmet GLB faces backward relative to the RB22 driver's head bone.
      // Correct its forward axis before measuring so the bounds-based fit keeps the mesh centered.
      source.rotation.y = Math.PI;
      source.updateMatrixWorld(true);
      const sourceBounds = new THREE.Box3().setFromObject(source);
      if (helmetTarget.isEmpty() || sourceBounds.isEmpty()) throw new Error("Replacement helmet mesh has no measurable geometry");
      const targetSize = helmetTarget.getSize(new THREE.Vector3());
      const sourceSize = sourceBounds.getSize(new THREE.Vector3());
      if (sourceSize.x <= 1e-6 || sourceSize.y <= 1e-6 || sourceSize.z <= 1e-6) {
        throw new Error("Replacement helmet mesh has a zero-sized axis");
      }

      fitted = new THREE.Group();
      fitted.name = "MAX_VERSTAPPEN_HELMET_FIT";
      fitted.scale.set(targetSize.x / sourceSize.x, targetSize.y / sourceSize.y, targetSize.z / sourceSize.z);
      fitted.position.copy(helmetTarget.getCenter(new THREE.Vector3()))
        .sub(sourceBounds.getCenter(new THREE.Vector3()).multiply(fitted.scale));
      fitted.add(source);
      fitted.updateMatrix();
      const restFit = referenceToHead.clone().multiply(fitted.matrix);
      fitted.matrixAutoUpdate = false;
      follower.head.parent!.add(fitted);
      follower.pose(fitted, restFit);
      source.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.castShadow = true;
        mesh.receiveShadow = true;
      });
      moveToDriverHeadLayer(fitted);
      root.updateMatrixWorld(true);

      driverHelmetCustom?.removeFromParent();
      if (driverHelmetCustom) disposeTree(driverHelmetCustom);
      driverHelmetCustom = fitted;
      driverHelmetRestFit = restFit;
      for (const name of DRIVER_HEAD_MESH_NAMES) {
        const part = helmetGroup.getObjectByName(name);
        if (!part) continue;
        if (!driverHeadOriginalVisibility.has(part)) driverHeadOriginalVisibility.set(part, part.visible);
        part.visible = false;
      }
      fitted = null;
      source = null;
    } catch (error) {
      if (fitted) {
        fitted.removeFromParent();
        disposeTree(fitted);
      } else if (source) {
        disposeTree(source);
      }
      if (request === driverHelmetRequest) console.warn("RB22 driver helmet mesh failed to load", error);
    }
  };

  const installVisual = (template: THREE.Group) => {
    modelTemplate = template;
    const built = buildRB22Car(
      template,
      { wheelbase: chassis.wheelbase, frontWeight: chassis.frontWeightFraction },
      { originalLivery: true, matrixLinks: assetTask === "opponents" }
    );
    built.group.name = "RB22_MODEL";
    modelOrientation.add(built.group);
    root.updateMatrixWorld(true);
    chassisGroup.attach(built.body);
    impactDeformation?.dispose();
    impactDeformation = createRB22ImpactDeformation(built.body);
    crashDebris?.dispose();
    crashDebris = createCrashDebris(root, [
      { part: 'front', objects: [built.frontWingFlap, built.frontWingFlap2] },
      { part: 'rear', objects: [built.drsFlap] },
      { part: 'fr', objects: [built.wheels[1].pivot] }, { part: 'fl', objects: [built.wheels[0].pivot] },
      { part: 'rr', objects: [built.wheels[3].pivot] }, { part: 'rl', objects: [built.wheels[2].pivot] },
    ]);
    for (const driver of built.driver) {
      helmetGroup.attach(driver);
      driver.traverse((object) => {
        if (DRIVER_HEAD_MESH_NAMES.has(object.name)) moveToDriverHeadLayer(object);
      });
    }
    built.setDriverVisible(true);
    built.setTireCompound(compound === "supersoft" ? "soft" : compound);
    root.updateMatrixWorld(true);
    if (assetTask === "car") {
      const reference = helmetGroup.getObjectByName("Joints_5_06");
      const shell = helmetGroup.getObjectByName("F1_6_M_Helmet_0");
      const head = helmetGroup.getObjectByName("F1_2_M_Head_0");
      if (reference && shell instanceof THREE.Mesh && head instanceof THREE.SkinnedMesh) {
        // Capture the fit in the resting head frame before the driving animation begins.
        if (shell instanceof THREE.SkinnedMesh) shell.skeleton.update();
        const worldToReference = reference.matrixWorld.clone().invert().multiply(shell.matrixWorld);
        const bounds = new THREE.Box3().makeEmpty();
        const point = new THREE.Vector3();
        for (let vertex = 0; vertex < shell.geometry.getAttribute("position").count; vertex++) {
          if (shell instanceof THREE.SkinnedMesh) shell.getVertexPosition(vertex, point);
          else point.fromBufferAttribute(shell.geometry.getAttribute("position"), vertex);
          bounds.expandByPoint(point.applyMatrix4(worldToReference));
        }
        const follower = createHelmetHeadFollower(head);
        if (follower) driverHelmetMount = {
          follower,
          referenceToHead: head.matrixWorld.clone().invert().multiply(reference.matrixWorld),
          bounds,
        };
      }
    }
    built.updateArms();
    armSteeringAngle = built.steeringWheel.rotation.x;
    if (assetTask === "car" && typeof document !== "undefined") {
      const display = new SteeringWheelDisplay(built.steeringWheel, undefined, {
        material: "gp21_LCD.003",
        keepAspect: true,
        showShiftLights: false,
      });
      if (display.found) {
        wheelDisplay = display;
        try {
          const track = getTrackData();
          const points = track.samples
            .filter((_, index) => index % 3 === 0 || index === track.samples.length - 1)
            .map((point) => new THREE.Vector2(point.position.x, point.position.z));
          wheelDisplay.setTrackMap(points, !track.pointToPoint);
        } catch {
          // The standalone car browser/thumbnail can build the rig before a circuit is active.
          // Keep the display working and leave its map panel blank until the next rig build on a track.
        }
      } else {
        display.dispose();
      }
    }

    const orderedWheels = [
      { wheel: built.wheels[1], isFront: true, isLeft: false },
      { wheel: built.wheels[0], isFront: true, isLeft: true },
      { wheel: built.wheels[3], isFront: false, isLeft: false },
      { wheel: built.wheels[2], isFront: false, isLeft: true },
    ];
    corners = orderedWheels.map(({ wheel, isFront, isLeft }) => {
      const position = wheel.pivot.getWorldPosition(new THREE.Vector3());
      root.worldToLocal(position);
      const seat = new THREE.Group();
      seat.position.copy(position);
      return {
        wheel,
        seat: { steer: seat, spin: wheel.spin, isFront, isLeft, restY: position.y, tyre: null },
      };
    });

    const correction = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), -Math.PI / 2);
    const eye = new THREE.Vector3(...built.eye).applyQuaternion(correction);
    const cockpit = eye.clone().add(RB22_CAMERA_TUNING.cockpit.offset);
    const tcam = eye.clone().add(RB22_CAMERA_TUNING.tcam.offset);
    cameraAnchors = {
      cockpit: cameraAnchor(
        cockpit,
        RB22_CAMERA_TUNING.cockpit.pitchDeg,
        RB22_CAMERA_TUNING.cockpit.fovDeg
      ),
      shoulder: cameraAnchor(eye.clone().add(new THREE.Vector3(0, 0.18, -0.3)), -8, 61),
      tcam: cameraAnchor(tcam, RB22_CAMERA_TUNING.tcam.pitchDeg, RB22_CAMERA_TUNING.tcam.fovDeg),
      dash: cameraAnchor(eye.clone().add(new THREE.Vector3(0, -0.12, 0.08)), -10, 55),
      bumper: cameraAnchor(new THREE.Vector3(0, 0.28, 2.15), -2, 55),
      nearChase: cameraAnchor(new THREE.Vector3(0, 1.1, -3.5), -8, 55),
      farChase: cameraAnchor(new THREE.Vector3(0, 1.8, -6.5), -8, 52),
    };
    visual = built as RB22GestureVisual;
    applyLivery(livery);
    if (skinManaged) void applySkin(skin ?? null);
    void applyDriverHelmet(driverHelmetUrl);
  };

  assetProgress.begin(assetTask);
  const modelUrl = rb22ModelUrlForQuality(modelQuality);
  void loadCachedRB22(modelUrl)
    .then((template) => {
      assetProgress.done(assetTask);
      if (!disposed) installVisual(template);
    })
    .catch((error: unknown) => {
      assetProgress.fail(assetTask);
      if (!disposed) console.error("RB22 car model failed to load:", error);
    });

  const updateFromTelemetry = (
    telemetry: CarTelemetry,
    pitchRad: number,
    rollRad: number,
    wheelRotationRad: number,
    dtSeconds?: number,
    wheels?: WheelSeating,
    crashFrame?: CrashVisualFrame
  ) => {
    chassisGroup.rotation.x = pitchRad;
    chassisGroup.rotation.z = rollRad;
    if (!visual) return;

    const damage = telemetry.race?.damage ?? telemetry.practiceDamage;
    impactDeformation?.update(damage);
    crashDebris?.update(damage, crashFrame);
    const playerStanding = telemetry.race?.standings.find((standing) => standing.isPlayer);
    const opponent = assetTask === "opponents";
    if (!opponent && playerStanding?.retired) {
      pitCrew?.update("exit", dtSeconds ?? 1 / 60, undefined, { retired: true });
      return;
    }
    const pitLane = telemetry.pitLane;
    if (opponent) {
      // AI service runs in the race simulation without spawning visible crews; the renderer hides the AI car in-lane.
      visual.group.visible = !pitLane;
      pitCrew?.dispose();
      pitCrew = null;
    } else {
      const pitService =
        pitLane?.phase === "service" ||
        typeof pitLane?.serviceProgress === "number" ||
        telemetry.pit?.phase === "servicing" ||
        telemetry.race?.pitStop?.phase === "service";
      const pitCrewBox = pitCrewBoxForTelemetry(telemetry, false);
      const onApproach = Boolean(pitLane && pitCrewBox && pitCrewIsOnApproach(pitLane, pitCrewBox));
      if (!pitCrewBox) {
        pitCrew?.dispose();
        pitCrew = null;
      } else {
        const pitPhase = !pitLane && !playerStanding?.inPit
          ? "idle"
          : pitService
            ? "service"
            : telemetry.pit?.phase === "box"
              ? "box_entry"
              : pitLane?.phase === "out"
                ? pitLane.inLimitZone
                  ? "box_exit"
                  : "exit"
                : pitLane?.phase === "in"
                  ? pitLane.atBox
                    ? "box_entry"
                    : onApproach
                      ? "approach"
                      : "lane"
                  : telemetry.race?.pitStop?.phase ?? "lane";
        if (!pitCrew) pitCrew = createGltfPitCrew(livery.primary, livery.accent);
        const crewParent = root.parent;
        if (crewParent) anchorPitCrewAtBox(pitCrew.group, crewParent, pitCrewBox);
        const racePitBox = playerStanding?.pitBox;
        const serviceProgress =
          telemetry.pit?.phase === "servicing" && telemetry.pit.serviceTotalS > 0
            ? 1 - telemetry.pit.serviceLeftS / telemetry.pit.serviceTotalS
            : pitLane?.serviceProgress ??
              (racePitBox && racePitBox.totalS > 0 ? racePitBox.elapsedS / racePitBox.totalS : undefined);
        const distanceM = pitLane
          ? Math.hypot(pitCrewBox.laneM - pitLane.laneM, pitCrewBox.offsetM - pitLane.offsetM)
          : telemetry.race?.pitStop?.boxDistanceM;
        pitCrew.update(
          pitPhase === "lane" ? "idle" : pitPhase,
          dtSeconds ?? 1 / 60,
          serviceProgress,
          {
            distanceM: distanceM ?? Number.POSITIVE_INFINITY,
            trafficAhead: pitLane?.trafficAhead ?? telemetry.race?.pitStop?.trafficAhead,
          }
        );
      }
    }

    const roadWheelRad = -telemetry.steering * maxRoadWheelRad;
    const frameDelta = Math.min(Math.max(dtSeconds ?? 1 / 60, 0), 0.1);
    elapsedSeconds += frameDelta;
    if (lastGear !== null && telemetry.gear !== lastGear && elapsedSeconds - lastDriverGestureAtSeconds > 0.18) {
      visual.triggerDriverGesture(telemetry.gear > lastGear ? "shiftUp" : "shiftDown");
      lastDriverGestureAtSeconds = elapsedSeconds;
    }
    lastGear = telemetry.gear;
    visual.updateDriverGesture(frameDelta);
    for (const { wheel, seat } of corners) {
      if (seat.isFront) {
        const inside = (roadWheelRad > 0) === seat.isLeft;
        wheel.pivot.rotation.y = roadWheelRad * (inside ? 1.06 : 0.94);
      }
      wheel.spin.rotation.z = wheelVisualRotationRad(wheelRotationRad);
      if (wheels) wheel.pivot.position.y = seat.restY + cornerRoadHeight(seat, wheels);
    }
    visual.updateSuspension();
    // The telemetry wear percentage follows each compound's own wear curve and sets the visual aging pace.
    visual.updateTireWear(telemetry.tireWearPct);

    const aero = telemetry.activeAeroMode === "X_MODE" ? 1 : 0;
    const drsFlap = visual.drsFlap;
    const rearTarget =
      Number(drsFlap.userData.closedRotation ?? 0) +
      Number(drsFlap.userData.openingDirection ?? 1) *
        Number(drsFlap.userData.openAngle ?? 0) *
        aero;
    drsFlap.rotation.x = THREE.MathUtils.lerp(drsFlap.rotation.x, rearTarget, 0.24);
    for (const flap of [visual.frontWingFlap, visual.frontWingFlap2]) {
      if (!flap) continue;
      const frontTarget = Number(flap.userData.closedRotation ?? flap.rotation.x) + 0.2 * aero;
      flap.rotation.x = THREE.MathUtils.lerp(flap.rotation.x, frontTarget, 0.24);
    }
    visual.steeringWheel.rotation.x = -roadWheelRad * STEERING_RATIO;
    if (Math.abs(visual.steeringWheel.rotation.x - armSteeringAngle) > 1e-4) {
      visual.updateArms();
      armSteeringAngle = visual.steeringWheel.rotation.x;
    }

    const shiftLedMaterials = visual.shiftLedMaterials;
    const { lit, atShift } = revLeds(
      telemetry.rpm,
      revRangeFor(telemetry.f12026?.carId),
      shiftLedMaterials.length
    );
    const flashOn = Math.floor((elapsedSeconds * 1000) / 100) % 2 === 0;
    shiftLedMaterials.forEach((material, index) => {
      const ledIndex = shiftLedMaterials.length - index - 1;
      const active = atShift ? flashOn : ledIndex < lit;
      material.color.setHex(active ? SHIFT_LED_COLORS[revLedBand(ledIndex, shiftLedMaterials.length)] : 0x11151c);
    });
    wheelDisplay?.update(telemetry, elapsedSeconds * 1000);
    visual.updateHead({
      ax: telemetry.longitudinalG * 9.81,
      ay: telemetry.lateralG * 9.81,
      steer: telemetry.steering,
      speed: telemetry.speedMs,
      time: elapsedSeconds,
    });
    if (driverHelmetCustom && driverHelmetRestFit && driverHelmetMount) {
      driverHelmetMount.follower.pose(driverHelmetCustom, driverHelmetRestFit);
    }
  };

  return {
    root,
    chassisGroup,
    helmetGroup,
    hasDriverInHelmetGroup: true,
    setLivery: (next) => {
      livery = next;
      pitCrew?.setTeamColor(next.primary, next.accent);
      applyLivery(next);
    },
    setSkin: (next) => {
      skinManaged = next !== null;
      skin = next;
      return applySkin(next);
    },
    setDriverHelmet: (nextUrl) => {
      driverHelmetUrl = nextUrl;
      return applyDriverHelmet(nextUrl);
    },
    setTireCompound: (next) => {
      compound = next;
      visual?.setTireCompound(next === "supersoft" ? "soft" : next);
    },
    getCameraAnchors: () => cameraAnchors,
    getLc26Body: () => null,
    updateFromTelemetry,
    cycleWheelScreen: (direction: -1 | 1) => wheelDisplay?.cyclePage(direction),
    triggerDriverGesture: (gesture) => {
      visual?.triggerDriverGesture(gesture);
      lastDriverGestureAtSeconds = elapsedSeconds;
    },
    updateSignalLights: (telemetry, context) => {
      visual?.updateSignalLights({
        throttle: telemetry.throttle,
        brake: telemetry.brake,
        mgukPowerKw: telemetry.mgukPowerKw,
        rainIntensity: context.rainIntensity,
        skyLight: context.skyLight,
        yellowWarning: context.yellowWarning,
        time: context.timeSeconds,
      });
    },
    dispose: () => {
      disposed = true;
      impactDeformation?.dispose();
      impactDeformation = null;
      crashDebris?.dispose();
      crashDebris = null;
      driverHelmetRequest++;
      if (driverHelmetCustom) {
        driverHelmetCustom.removeFromParent();
        disposeTree(driverHelmetCustom);
        driverHelmetCustom = null;
      }
      pitCrew?.dispose();
      pitCrew = null;
      wheelDisplay?.dispose();
      wheelDisplay = null;
      root.removeFromParent();
    },
  };
}
