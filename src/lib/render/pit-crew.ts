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
  | "exit";

interface CrewMember {
  group: THREE.Group;
  leftArm: THREE.Group;
  rightArm: THREE.Group;
  index: number;
  jackHandler: boolean;
}

export interface PitCrew {
  group: THREE.Group;
  update: (phase: PitCrewPhase, dtSeconds: number) => void;
  dispose: () => void;
}

export function createPitCrew(): PitCrew {
  const group = new THREE.Group();
  group.name = "PIT_CREW";
  group.visible = false;

  const suit = new THREE.MeshStandardMaterial({ color: 0x182431, roughness: 0.82 });
  const accent = new THREE.MeshStandardMaterial({ color: 0x32d4e8, roughness: 0.58, metalness: 0.08 });
  const helmet = new THREE.MeshStandardMaterial({ color: 0xe7edf2, roughness: 0.34 });
  const visor = new THREE.MeshStandardMaterial({ color: 0x14384a, roughness: 0.18, metalness: 0.38 });
  const bodyGeometry = new THREE.CapsuleGeometry(0.13, 0.38, 4, 8);
  const limbGeometry = new THREE.CapsuleGeometry(0.045, 0.35, 3, 6);
  const headGeometry = new THREE.SphereGeometry(0.105, 10, 8);
  const visorGeometry = new THREE.SphereGeometry(0.078, 8, 6, 0, Math.PI, 0.55, 0.46);
  const armGeometry = new THREE.CapsuleGeometry(0.038, 0.27, 3, 6);
  const workers: CrewMember[] = [];

  const addMesh = (parent: THREE.Object3D, geometry: THREE.BufferGeometry, material: THREE.Material) => {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    parent.add(mesh);
    return mesh;
  };

  const addWorker = (x: number, z: number, index: number, jackHandler: boolean) => {
    const worker = new THREE.Group();
    worker.name = jackHandler ? `PIT_CREW_JACK_${index}` : `PIT_CREW_TYRE_${index}`;
    worker.position.set(x, 0, z);
    worker.rotation.y = Math.atan2(-x, -z);
    group.add(worker);

    const torso = addMesh(worker, bodyGeometry, suit);
    torso.position.y = 0.78;
    const stripe = addMesh(worker, new THREE.BoxGeometry(0.16, 0.045, 0.145), accent);
    stripe.position.set(0, 0.81, 0.11);
    const head = addMesh(worker, headGeometry, helmet);
    head.position.y = 1.18;
    const faceplate = addMesh(worker, visorGeometry, visor);
    faceplate.position.set(0, 1.18, 0.072);
    const leftLeg = addMesh(worker, limbGeometry, suit);
    leftLeg.position.set(-0.09, 0.22, 0);
    const rightLeg = addMesh(worker, limbGeometry, suit);
    rightLeg.position.set(0.09, 0.22, 0);

    const makeArm = (side: -1 | 1) => {
      const pivot = new THREE.Group();
      pivot.name = side < 0 ? "PIT_CREW_ARM_LEFT" : "PIT_CREW_ARM_RIGHT";
      pivot.position.set(side * 0.17, 0.99, 0.02);
      pivot.rotation.x = -Math.PI / 2;
      worker.add(pivot);
      const arm = addMesh(pivot, armGeometry, accent);
      arm.position.y = -0.145;
      return pivot;
    };

    workers.push({
      group: worker,
      leftArm: makeArm(-1),
      rightArm: makeArm(1),
      index,
      jackHandler,
    });
  };

  let index = 0;
  for (const z of [-1.02, 1.02]) {
    for (const x of [-1.2, 1.2]) addWorker(x, z, index++, false);
  }
  addWorker(0, 2.15, index++, true);
  addWorker(0, -2.15, index, true);

  let elapsedS = 0;
  const update = (phase: PitCrewPhase, dtSeconds: number) => {
    const visible = phase === "box_entry" || phase === "service" || phase === "box_exit";
    group.visible = visible;
    if (!visible) return;

    const dt = Number.isFinite(dtSeconds) ? Math.min(0.1, Math.max(0, dtSeconds)) : 0;
    elapsedS += dt;
    const servicing = phase === "service";
    for (const worker of workers) {
      const cycle = elapsedS * (servicing ? 12 : 5) + worker.index * 0.85;
      const reach = worker.jackHandler ? 0.48 : 0.34;
      const action = Math.sin(cycle) * reach;
      worker.leftArm.rotation.z = action;
      worker.rightArm.rotation.z = -action * (worker.jackHandler ? 0.85 : 0.6);
      worker.group.position.y = Math.abs(Math.sin(cycle * 0.5)) * (servicing ? 0.008 : 0.02);
      worker.group.rotation.x = servicing ? Math.sin(cycle) * 0.015 : 0;
    }
  };

  return {
    group,
    update,
    dispose: () => {
      group.removeFromParent();
      bodyGeometry.dispose();
      limbGeometry.dispose();
      headGeometry.dispose();
      visorGeometry.dispose();
      armGeometry.dispose();
      for (const child of group.children) {
        child.traverse((object) => {
          if (object instanceof THREE.Mesh) {
            if (
              object.geometry !== bodyGeometry &&
              object.geometry !== limbGeometry &&
              object.geometry !== headGeometry &&
              object.geometry !== visorGeometry &&
              object.geometry !== armGeometry
            ) {
              object.geometry.dispose();
            }
          }
        });
      }
      suit.dispose();
      accent.dispose();
      helmet.dispose();
      visor.dispose();
    },
  };
}
