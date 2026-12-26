import type * as THREE from "three";

export interface RB22Wheel {
  pivot: THREE.Group;
  spin: THREE.Group;
  front: boolean;
}

export interface RB22Visual {
  group: THREE.Group;
  body: THREE.Group;
  wheels: RB22Wheel[];
  driver: THREE.Object3D[];
  driverHead: THREE.Bone | null;
  steeringWheel: THREE.Object3D;
  drsFlap: THREE.Object3D;
  rearLights: THREE.Object3D | undefined;
  rearStatusLights: THREE.Object3D | undefined;
  rearLedLights: THREE.Object3D | undefined;
  yellowLights: THREE.Object3D | undefined;
  mirrors: THREE.Object3D[];
  frontWingFlap?: THREE.Object3D | null;
  frontWingFlap2?: THREE.Object3D | null;
  shiftLedMaterials: THREE.MeshBasicMaterial[];
  eye: [number, number, number];
  setDriverVisible(visible: boolean): void;
  setTireCompound(compound: "soft" | "medium" | "hard" | "intermediate" | "wet"): string;
  updateTireWear(wearPct: [number, number, number, number]): void;
  setCustomLivery(maps: { paint: THREE.Texture; decals: THREE.Texture; accent: number } | null): boolean;
  setOriginalLivery(enabled: boolean): boolean;
  updateArms(lockAngle?: number): void;
  triggerDriverGesture(gesture: "shiftUp" | "shiftDown" | "x" | "b"): void;
  updateDriverGesture(dtSeconds: number): void;
  updateSuspension(): void;
  updateHead(input?: { ax?: number; ay?: number; steer?: number; speed?: number; time?: number }): void;
  updateSignalLights(input: {
    throttle: number;
    brake: number;
    mgukPowerKw: number;
    rainIntensity: number;
    skyLight: number;
    yellowWarning: boolean;
    time: number;
  }): void;
}

export declare const RB22_URL: string;
export declare const RB22_LOD1_URL: string;
export declare const RB22_LOD1_OPTIMIZED_URL: string;
export declare const STEERING_RATIO: number;
export declare const HAND_TRANSFER_ANGLE: number;
export interface RB22LiverySlot {
  role: string | number;
  c: readonly [number, number, number];
  n: THREE.Vector3;
  b?: THREE.Vector3;
  w: number;
  h: number;
  depth?: number;
  on?: "paint" | "decals";
}
export declare const LIVERY_SLOTS: readonly RB22LiverySlot[];
export declare function liveryTexels(
  template: THREE.Group,
  slots?: readonly RB22LiverySlot[],
  size?: number,
): ReadonlyArray<{ idx: Int32Array; s: Float32Array; t: Float32Array } | undefined>;
export declare function handTransferForAngle(angle: number, gripZ: number, lockAngle?: number): number;
export declare function createRB22LiveryMaps(
  template: THREE.Group,
  options: { paint: number; accent: number; secondary?: number; teamLabel?: string; index?: number; japan?: boolean },
): { paint: THREE.Texture; decals: THREE.Texture; accent: number };
export declare function loadRB22Template(source?: string): Promise<THREE.Group>;
export declare function buildRB22Car(
  template: THREE.Group,
  config: { wheelbase: number; frontWeight: number; [key: string]: unknown },
  options?: { paint?: number; accent?: number; helmet?: number; index?: number; suitIndex?: number; originalLivery?: boolean; matrixLinks?: boolean },
): RB22Visual;
export declare function prepareRB22Template(gltf: { scene: THREE.Group }): THREE.Group;
