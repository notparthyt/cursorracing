import * as THREE from "three";

interface AnimatedMaterial {
  material: THREE.MeshStandardMaterial;
  phase: number;
}

interface RestoredMesh {
  mesh: THREE.Mesh;
  material: THREE.Material | THREE.Material[];
  copies: THREE.Material[];
}

const HOTEL_PALETTE = [new THREE.Color(0x9a42ff), new THREE.Color(0xff315f), new THREE.Color(0x287eff)];

export function createVenueLandmarkAnimation(trackId: string, root: THREE.Object3D): {
  update: (elapsedSeconds: number, nightShare: number) => void;
  dispose: () => void;
} {
  const animated: AnimatedMaterial[] = [];
  const restored: RestoredMesh[] = [];
  if (trackId === "yas_marina_2021") {
    root.traverse((object) => {
      const mesh = object as THREE.Mesh;
      if (!mesh.isMesh || !/marinahotel/i.test(mesh.name)) return;
      const original = mesh.material;
      const sourceMaterials = Array.isArray(original) ? original : [original];
      let changed = false;
      const created: THREE.Material[] = [];
      const copies = sourceMaterials.map((source) => {
        if (!(source as THREE.MeshStandardMaterial).isMeshStandardMaterial) return source;
        const material = (source as THREE.MeshStandardMaterial).clone();
        if (!material.emissiveMap) material.emissiveMap = material.map;
        animated.push({ material, phase: animated.length * 0.42 });
        created.push(material);
        changed = true;
        return material;
      });
      if (!changed) return;
      mesh.material = Array.isArray(original) ? copies : copies[0];
      restored.push({ mesh, material: original, copies: created });
    });
  }

  const color = new THREE.Color();
  let disposed = false;
  return {
    update(elapsedSeconds, nightShare) {
      if (disposed || animated.length === 0 || !Number.isFinite(elapsedSeconds)) return;
      const night = THREE.MathUtils.clamp(nightShare, 0, 1);
      for (const entry of animated) {
        const progress = ((elapsedSeconds * 0.18 + entry.phase) % 3 + 3) % 3;
        const from = Math.floor(progress);
        const blend = progress - from;
        const smooth = blend * blend * (3 - 2 * blend);
        color.copy(HOTEL_PALETTE[from]).lerp(HOTEL_PALETTE[(from + 1) % 3], smooth);
        entry.material.emissive.copy(color);
        entry.material.emissiveIntensity = (0.06 + 1.1 * night) * (0.8 + 0.2 * Math.sin(elapsedSeconds * 1.4 + entry.phase));
      }
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      for (const entry of restored) {
        entry.mesh.material = entry.material;
        for (const material of entry.copies) material.dispose();
      }
    },
  };
}
