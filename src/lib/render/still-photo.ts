import * as THREE from "three";

export type StillPhoto = (progress: (samples: number) => void, signal: AbortSignal) => Promise<Blob>;

// Build a bounded, static snapshot. The live scene and its materials remain untouched.
function photoScene(source: THREE.Scene, camera: THREE.PerspectiveCamera, owned: THREE.Material[]): THREE.Scene {
  source.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);
  const result = new THREE.Scene();
  result.background = source.background instanceof THREE.Color ? source.background.clone() : new THREE.Color(0x879db6);
  if (source.environment?.mapping === THREE.EquirectangularReflectionMapping) result.environment = source.environment;
  const frustum = new THREE.Frustum().setFromProjectionMatrix(
    new THREE.Matrix4().multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
  );
  const meshes: { mesh: THREE.Mesh; matrix: THREE.Matrix4; distance: number; triangles: number }[] = [];
  const box = new THREE.Box3();
  const center = new THREE.Vector3();
  const instance = new THREE.Matrix4();
  source.traverseVisible((object) => {
    if (object instanceof THREE.Light && !(object instanceof THREE.AmbientLight)) {
      const light = object.clone();
      light.matrixAutoUpdate = false;
      light.matrix.copy(object.matrixWorld);
      result.add(light);
      if (light instanceof THREE.DirectionalLight || light instanceof THREE.SpotLight) {
        const original = object as THREE.DirectionalLight | THREE.SpotLight;
        light.target.position.setFromMatrixPosition(original.target.matrixWorld);
        result.add(light.target);
      }
      return;
    }
    if (!(object instanceof THREE.Mesh) || object instanceof THREE.SkinnedMesh) return;
    const geometry = object.geometry;
    if (!geometry.getAttribute("position")) return;
    if (!geometry.boundingBox) geometry.computeBoundingBox();
    if (!geometry.boundingBox) return;
    const triangles = Math.floor((geometry.index?.count ?? geometry.getAttribute("position").count) / 3);
    const add = (matrix: THREE.Matrix4) => {
      box.copy(geometry.boundingBox!).applyMatrix4(matrix);
      if (!frustum.intersectsBox(box)) return;
      box.getCenter(center);
      const distance = center.distanceTo(camera.position);
      if (distance > 250) return;
      meshes.push({ mesh: object, matrix: matrix.clone(), distance, triangles });
    };
    if (object instanceof THREE.InstancedMesh) {
      for (let i = 0; i < Math.min(object.count, 10000); i++) {
        object.getMatrixAt(i, instance);
        add(new THREE.Matrix4().multiplyMatrices(object.matrixWorld, instance));
      }
    } else add(object.matrixWorld);
  });
  const materials = new Map<THREE.Material, THREE.Material>();
  const convert = (material: THREE.Material) => {
    const cached = materials.get(material);
    if (cached) return cached;
    const standard = material as THREE.MeshStandardMaterial;
    const copy = new THREE.MeshStandardMaterial({
      color: standard.color instanceof THREE.Color ? standard.color : 0xffffff,
      map: standard.map ?? null,
      normalMap: standard.normalMap ?? null,
      roughnessMap: standard.roughnessMap ?? null,
      metalnessMap: standard.metalnessMap ?? null,
      roughness: standard.roughness ?? 0.8,
      metalness: standard.metalness ?? 0,
      side: standard.side,
      alphaTest: standard.alphaTest,
      transparent: standard.transparent,
      opacity: standard.opacity,
    });
    materials.set(material, copy);
    owned.push(copy);
    return copy;
  };
  let budget = 4_000_000;
  for (const item of meshes.sort((a, b) => a.distance - b.distance)) {
    if (item.triangles > budget || result.children.length > 2500) continue;
    budget -= item.triangles;
    const original = item.mesh.material;
    const material = Array.isArray(original) ? original.map(convert) : convert(original);
    const mesh = new THREE.Mesh(item.mesh.geometry, material);
    mesh.matrixAutoUpdate = false;
    mesh.matrix.copy(item.matrix);
    result.add(mesh);
  }
  return result;
}

export async function renderStillPhoto(
  scene: THREE.Scene,
  camera: THREE.PerspectiveCamera,
  width: number,
  height: number,
  progress: (samples: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const { WebGLPathTracer } = await import("three-gpu-pathtracer");
  if (signal.aborted) throw new Error("Photo cancelled");
  const owned: THREE.Material[] = [];
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
  let tracer: InstanceType<typeof WebGLPathTracer> | undefined;
  try {
    const scale = Math.min(1, 1920 / Math.max(1, width), 1080 / Math.max(1, height));
    renderer.setSize(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    const stillCamera = camera.clone();
    stillCamera.matrixAutoUpdate = false;
    stillCamera.matrix.copy(camera.matrixWorld);
    stillCamera.matrixWorld.copy(camera.matrixWorld);
    stillCamera.matrixWorldInverse.copy(camera.matrixWorldInverse);
    const snapshot = photoScene(scene, stillCamera, owned);
    tracer = new WebGLPathTracer(renderer);
    tracer.tiles.set(2, 2);
    tracer.textureSize.set(512, 512);
    tracer.bounces = 3;
    tracer.renderDelay = 0;
    tracer.fadeDuration = 0;
    tracer.setScene(snapshot, stillCamera);
    const start = performance.now();
    while (tracer.samples < 16 && performance.now() - start < 60_000) {
      if (signal.aborted) throw new Error("Photo cancelled");
      tracer.renderSample();
      progress(Math.floor(tracer.samples));
      await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
    }
    if (signal.aborted || tracer.samples < 1) throw new Error("Photo rendering did not finish");
    tracer.renderSample();
    return await new Promise<Blob>((resolve, reject) => {
      renderer.domElement.toBlob((blob) => blob ? resolve(blob) : reject(new Error("Could not save photo")), "image/png");
    });
  } finally {
    tracer?.dispose();
    owned.forEach((material) => material.dispose());
    renderer.dispose();
    renderer.forceContextLoss();
  }
}
