import * as THREE from "three";

export type PitCrewPhase =
  | "idle"
  | "queued"
  | "approach"
  | "lane"
  | "box_entry"
  | "turn_in"
  | "stop_go"
  | "service"
  | "turn_out"
  | "box_exit"
  | "exit"
  | "released";

interface CrewMember {
  group: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  drill: THREE.Group | null;
  oldTyre: THREE.Group | null;
  newTyre: THREE.Group | null;
  wheelAnchor: THREE.Object3D | null;
  handPosition: THREE.Vector3;
  wheelPosition: THREE.Vector3;
  retiredTyrePosition: THREE.Vector3;
  index: number;
  side: -1 | 1;
  jackHandler: boolean;
}

export interface PitCrew {
  group: THREE.Group;
  setWheels: (wheels: readonly THREE.Object3D[]) => void;
  setApproachProgress?: (progress: number, dtSeconds: number) => void;
  updateTireProps?: (servicing: boolean, serviceProgress: number) => void;
  setPropsOnly?: () => void;
  setTeamColor: (primary: string, accent?: string) => void;
  update: (phase: PitCrewPhase, dtSeconds: number, serviceProgress?: number) => void;
  dispose: () => void;
}

const clamp01 = (value: number) => Math.min(1, Math.max(0, value));
const smooth = (value: number) => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};

const geometryCache = new Map<string, THREE.BufferGeometry>();
const materialCache = new Map<string, THREE.Material>();

const cachedGeometry = (key: string, create: () => THREE.BufferGeometry): THREE.BufferGeometry => {
  const existing = geometryCache.get(key);
  if (existing) return existing;
  const geometry = create();
  geometryCache.set(key, geometry);
  return geometry;
};

const cachedMaterial = <T extends THREE.Material>(key: string, create: () => T): T => {
  const existing = materialCache.get(key) as T | undefined;
  if (existing) return existing;
  const material = create();
  materialCache.set(key, material);
  return material;
};

export function createPitCrew(chassisGroup?: THREE.Group): PitCrew {
  const group = new THREE.Group();
  group.name = "PIT_CREW";
  group.visible = false;

  const suit = cachedMaterial("suit", () => new THREE.MeshStandardMaterial({ color: 0x182431, roughness: 0.82 })).clone();
  const accent = cachedMaterial("accent", () => new THREE.MeshStandardMaterial({ color: 0x32d4e8, roughness: 0.58, metalness: 0.08 })).clone();
  const helmet = cachedMaterial("helmet", () => new THREE.MeshStandardMaterial({ color: 0xe7edf2, roughness: 0.34 }));
  const visor = cachedMaterial("visor", () => new THREE.MeshStandardMaterial({ color: 0x14384a, roughness: 0.18, metalness: 0.38 }));
  const tireMaterial = cachedMaterial("tire", () => new THREE.MeshStandardMaterial({ color: 0x111315, roughness: 0.94 }));
  const rimMaterial = cachedMaterial("rim", () => new THREE.MeshStandardMaterial({ color: 0x89949c, roughness: 0.35, metalness: 0.82 }));
  const toolMaterial = cachedMaterial("tool", () => new THREE.MeshStandardMaterial({ color: 0x253542, roughness: 0.4, metalness: 0.5 }));
  const jackMaterial = cachedMaterial("jack", () => new THREE.MeshStandardMaterial({ color: 0x263542, roughness: 0.42, metalness: 0.58 }));
  const bodyGeometry = cachedGeometry("body", () => new THREE.CapsuleGeometry(0.13, 0.38, 4, 8));
  const limbGeometry = cachedGeometry("limb", () => new THREE.CapsuleGeometry(0.045, 0.35, 3, 6));
  const headGeometry = cachedGeometry("head", () => new THREE.SphereGeometry(0.105, 10, 8));
  const visorGeometry = cachedGeometry("visor", () => new THREE.SphereGeometry(0.078, 8, 6, 0, Math.PI, 0.55, 0.46));
  const armGeometry = cachedGeometry("arm", () => new THREE.CapsuleGeometry(0.038, 0.27, 3, 6));
  const workers: CrewMember[] = [];
  const wheelAnchors: THREE.Object3D[] = [];
  const wheelVisibility = new Map<THREE.Object3D, boolean>();
  const jackLifts: THREE.Group[] = [];
  let propsOnly = false;

  const addMesh = (
    parent: THREE.Object3D,
    geometry: THREE.BufferGeometry,
    material: THREE.Material
  ) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    parent.add(mesh);
    return mesh;
  };

  const makeTyre = (name: string) => {
    const tyre = new THREE.Group();
    tyre.name = name;
    addMesh(tyre, cachedGeometry("tyre", () => new THREE.TorusGeometry(0.29, 0.075, 10, 24)), tireMaterial);
    const rim = addMesh(tyre, cachedGeometry("rim", () => new THREE.CylinderGeometry(0.18, 0.18, 0.09, 18)), rimMaterial);
    rim.rotation.x = Math.PI / 2;
    tyre.visible = false;
    return tyre;
  };

  const addWorker = (index: number, jackHandler: boolean, side: -1 | 1) => {
    const worker = new THREE.Group();
    worker.name = jackHandler ? `PIT_CREW_JACK_${index}` : `PIT_CREW_TYRE_${index}`;
    group.add(worker);

    const torso = addMesh(worker, bodyGeometry, suit);
    torso.position.y = 0.78;
    const stripe = addMesh(worker, cachedGeometry("stripe", () => new THREE.BoxGeometry(0.16, 0.045, 0.145)), accent);
    stripe.position.set(0, 0.81, 0.11);
    const head = addMesh(worker, headGeometry, helmet);
    head.position.y = 1.18;
    const faceplate = addMesh(worker, visorGeometry, visor);
    faceplate.position.set(0, 1.18, 0.072);
    const leftLeg = addMesh(worker, limbGeometry, suit);
    leftLeg.position.set(-0.09, 0.22, 0);
    const rightLeg = addMesh(worker, limbGeometry, suit);
    rightLeg.position.set(0.09, 0.22, 0);

    const makeArm = (armSide: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.name = armSide < 0 ? "PIT_CREW_ARM_LEFT" : "PIT_CREW_ARM_RIGHT";
      pivot.position.set(armSide * 0.17, 0.99, 0.02);
      pivot.rotation.x = -Math.PI / 2;
      worker.add(pivot);
      const arm = addMesh(pivot, armGeometry, accent);
      arm.position.y = -0.145;
      return pivot;
    };

    const drill = jackHandler ? null : new THREE.Group();
    if (drill) {
      drill.name = `PIT_CREW_IMPACT_GUN_${index}`;
      const barrel = addMesh(drill, cachedGeometry("drill-barrel", () => new THREE.CylinderGeometry(0.035, 0.045, 0.25, 8)), toolMaterial);
      barrel.rotation.x = Math.PI / 2;
      barrel.position.z = 0.12;
      const grip = addMesh(drill, cachedGeometry("drill-grip", () => new THREE.BoxGeometry(0.06, 0.12, 0.07)), accent);
      grip.position.set(0, -0.085, 0.045);
      worker.add(drill);
      drill.position.set(side * 0.17, 0.55, 0.2);
    }

    const oldTyre = jackHandler ? null : makeTyre(`PIT_CREW_OLD_TYRE_${index}`);
    const newTyre = jackHandler ? null : makeTyre(`PIT_CREW_NEW_TYRE_${index}`);
    if (oldTyre) worker.add(oldTyre);
    if (newTyre) worker.add(newTyre);

    workers.push({
      group: worker,
      leftArm: makeArm(-1),
      rightArm: makeArm(1),
      drill,
      oldTyre,
      newTyre,
      wheelAnchor: null,
      handPosition: new THREE.Vector3(side * 0.2, 0.52, 0.14),
      wheelPosition: new THREE.Vector3(),
      retiredTyrePosition: new THREE.Vector3(side * 0.98, 0.18, 0.1),
      index,
      side,
      jackHandler,
    });
  };

  for (let i = 0; i < 4; i++) addWorker(i, false, i % 2 === 0 ? 1 : -1);
  addWorker(4, true, 1);
  addWorker(5, true, -1);

  for (const z of [2.28, -2.28]) {
    const jack = new THREE.Group();
    jack.name = z > 0 ? "PIT_CREW_FRONT_JACK" : "PIT_CREW_REAR_JACK";
    jack.position.set(0, 0.08, z);
    group.add(jack);
    const base = addMesh(jack, cachedGeometry("jack-base", () => new THREE.BoxGeometry(0.48, 0.08, 0.72)), jackMaterial);
    base.position.y = 0.02;
    const lift = new THREE.Group();
    lift.name = "PIT_CREW_JACK_LIFT";
    jack.add(lift);
    const arm = addMesh(lift, cachedGeometry("jack-arm", () => new THREE.BoxGeometry(0.12, 0.52, 0.08)), accent);
    arm.position.y = 0.28;
    const pad = addMesh(lift, cachedGeometry("jack-pad", () => new THREE.BoxGeometry(0.38, 0.07, 0.16)), jackMaterial);
    pad.position.y = 0.55;
    jackLifts.push(lift);
  }

  const setWheels = (wheels: readonly THREE.Object3D[]) => {
    for (const [wheel, visible] of wheelVisibility) wheel.visible = visible;
    wheelAnchors.splice(0, wheelAnchors.length, ...wheels.slice(0, 4));
    wheelVisibility.clear();
    for (let i = 0; i < workers.length; i++) {
      const worker = workers[i];
      if (worker.jackHandler) continue;
      const anchor = wheelAnchors[worker.index] ?? null;
      worker.wheelAnchor = anchor;
      if (anchor) {
        wheelVisibility.set(anchor, anchor.visible);
        anchor.updateMatrix();
        worker.wheelPosition.setFromMatrixPosition(anchor.matrix);
        worker.group.position.set(worker.wheelPosition.x + worker.side * 0.72, 0, worker.wheelPosition.z);
        const dx = worker.wheelPosition.x - worker.group.position.x;
        const dz = worker.wheelPosition.z - worker.group.position.z;
        worker.group.rotation.y = Math.atan2(dx, dz);
        const propRotation = (worker.side > 0 ? -Math.PI / 2 : Math.PI / 2) - worker.group.rotation.y;
        worker.oldTyre?.rotation.set(0, propRotation, 0);
        worker.newTyre?.rotation.set(0, propRotation, 0);
        worker.wheelPosition.set(dx, 0.38, dz).applyAxisAngle(new THREE.Vector3(0, 1, 0), -worker.group.rotation.y);
      }
      if (worker.oldTyre) worker.oldTyre.position.copy(worker.handPosition);
      if (worker.newTyre) worker.newTyre.position.copy(worker.handPosition);
    }
    const front = wheelAnchors[0];
    const rear = wheelAnchors[2];
    if (front) {
      jackLifts[0].parent?.position.set(0, 0.08, front.position.z + 0.82);
      const handler = workers[4].group;
      handler.position.set(0, 0, front.position.z + 1.12);
      handler.rotation.y = Math.PI;
    }
    if (rear) {
      jackLifts[1].parent?.position.set(0, 0.08, rear.position.z - 0.82);
      const handler = workers[5].group;
      handler.position.set(0, 0, rear.position.z - 1.12);
      handler.rotation.y = 0;
    }
  };

  const updateTireProps = (servicing: boolean, progress: number) => {
    if (propsOnly) group.visible = servicing;
    const oldSettled = smooth((progress - 0.48) / 0.08);
    const newProgress = smooth((progress - 0.54) / 0.26);
    for (const worker of workers) {
      if (worker.jackHandler) continue;
      if (worker.oldTyre) {
        worker.oldTyre.visible = servicing && progress >= 0.25 && progress < 0.84;
        worker.oldTyre.position.copy(worker.wheelPosition).lerp(worker.retiredTyrePosition, oldSettled);
      }
      if (worker.newTyre) {
        worker.newTyre.visible = servicing && progress >= 0.54 && progress < 0.84;
        worker.newTyre.position.copy(worker.handPosition).lerp(worker.wheelPosition, newProgress);
      }
    }
  };

  const setPropsOnly = () => {
    propsOnly = true;
    for (const worker of workers) {
      for (const child of worker.group.children) {
        child.visible = child === worker.oldTyre || child === worker.newTyre;
      }
    }
    for (const child of group.children) {
      if (!workers.some((worker) => worker.group === child)) child.visible = false;
    }
  };

  let elapsedS = 0;
  let releaseElapsedS = -1;
  let lastPhase: PitCrewPhase = "idle";
  const chassisBaseY = chassisGroup?.position.y ?? 0;
  const update = (phase: PitCrewPhase, dtSeconds: number, serviceProgress?: number) => {
    const dt = Number.isFinite(dtSeconds) ? Math.min(0.1, Math.max(0, dtSeconds)) : 0;
    const servicing = phase === "service";
    if (servicing && lastPhase !== "service") {
      elapsedS = 0;
      releaseElapsedS = -1;
    } else if (!servicing && lastPhase === "service") {
      releaseElapsedS = 0;
    }

    let progress = 0;
    if (servicing) {
      elapsedS += dt;
      progress = Number.isFinite(serviceProgress) ? clamp01(serviceProgress as number) : clamp01(elapsedS / 3.5);
    } else if (releaseElapsedS >= 0) {
      releaseElapsedS += dt;
      if (releaseElapsedS >= 0.38) releaseElapsedS = -1;
    }
    lastPhase = phase;

    const releaseActive = releaseElapsedS >= 0;
    const visible =
      phase === "approach" ||
      phase === "box_entry" ||
      phase === "service" ||
      phase === "box_exit" ||
      releaseActive;
    group.visible = visible;
    if (!visible) {
      for (const [wheel, originalVisible] of wheelVisibility) wheel.visible = originalVisible;
      if (chassisGroup) chassisGroup.position.y = chassisBaseY;
      return;
    }

    const lifted = servicing ? smooth(progress / 0.12) * (1 - smooth((progress - 0.84) / 0.14)) : 0;
    const releasing = releaseActive ? 1 - smooth(releaseElapsedS / 0.38) : 0;
    if (chassisGroup) chassisGroup.position.y = chassisBaseY + 0.085 * Math.max(lifted, releasing);
    for (const jack of jackLifts) jack.scale.y = 1 + 0.35 * Math.max(lifted, releasing);

    const wheelHidden = servicing && progress >= 0.25 && progress < 0.84;
    for (const [wheel, originalVisible] of wheelVisibility) wheel.visible = wheelHidden ? false : originalVisible;
    for (const worker of workers) {
      const cycle = elapsedS * 15 + worker.index * 0.85;
      const action = servicing ? Math.sin(cycle) : Math.sin(elapsedS * 5 + worker.index);
      worker.leftArm.rotation.z = action * (worker.jackHandler ? 0.48 : 0.35);
      worker.rightArm.rotation.z = -action * (worker.jackHandler ? 0.42 : 0.3);
      worker.group.position.y = Math.abs(action) * (servicing ? 0.008 : 0.02);
      worker.group.rotation.x = servicing && !worker.jackHandler ? Math.sin(cycle * 0.5) * 0.025 : 0;
      if (worker.drill) {
        const drilling = servicing && ((progress >= 0.06 && progress < 0.25) || (progress >= 0.68 && progress < 0.82));
        worker.drill.visible = drilling;
        worker.drill.rotation.z = drilling ? Math.sin(cycle * 2.8) * 0.12 : 0;
      }
    }
    updateTireProps(servicing, progress);
  };

  return {
    group,
    setWheels,
    updateTireProps,
    setPropsOnly,
    setTeamColor: (primary, accentColor) => {
      suit.color.set(primary);
      if (accentColor) accent.color.set(accentColor);
    },
    update,
    dispose: () => {
      for (const [wheel, originalVisible] of wheelVisibility) wheel.visible = originalVisible;
      if (chassisGroup) chassisGroup.position.y = chassisBaseY;
      suit.dispose();
      accent.dispose();
      group.removeFromParent();
    },
  };
}
