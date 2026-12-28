import * as THREE from "three";

export const BIKE_PAINTS = [
  { id: "scarlet", name: "Scarlet", color: 0xd7162c, accent: 0xf4e8d5 },
  { id: "azure", name: "Azure", color: 0x145ad6, accent: 0x80e5ff },
  { id: "carbon", name: "Carbon", color: 0x292d35, accent: 0xd2ff31 },
  { id: "sunset", name: "Sunset", color: 0xf06a16, accent: 0x191c28 },
];
/** Original GP-style geometry. Local +Z is forward and Y is up. */
export function createBike(paint = 0) {
  const root = new THREE.Group(), lean = new THREE.Group();
  root.add(lean);
  const p = BIKE_PAINTS[paint] ?? BIKE_PAINTS[0];
  const mat = (color: number, roughness = 0.45, metalness = 0.1) => new THREE.MeshStandardMaterial({ color, roughness, metalness });
  const shell = mat(p.color, 0.25, 0.35), stripe = mat(p.accent, 0.3, 0.25);
  const carbon = mat(0x22252b, 0.48, 0.35), rubber = mat(0x17191c, 0.85);
  const metal = mat(0x87919b, 0.3, 0.8), gold = mat(0xb19a60, 0.3, 0.75);
  const suit = mat(0x272c38), visor = mat(0x111c2c, 0.13, 0.75);
  function mesh(parent: THREE.Object3D, geo: THREE.BufferGeometry, material: THREE.Material, x = 0, y = 0, z = 0) {
    const m = new THREE.Mesh(geo, material); m.position.set(x, y, z); parent.add(m); return m;
  }
  function oval(parent: THREE.Object3D, material: THREE.Material, x: number, y: number, z: number, a: number, b: number, c: number) {
    const m = mesh(parent, new THREE.SphereGeometry(1, 20, 14), material, x, y, z); m.scale.set(a, b, c); return m;
  }
  function rod(parent: THREE.Object3D, material: THREE.Material, a: number[], b: number[], radius: number) {
    const start = new THREE.Vector3(...a as [number, number, number]), end = new THREE.Vector3(...b as [number, number, number]);
    const m = mesh(parent, new THREE.CylinderGeometry(radius, radius, start.distanceTo(end), 10), material);
    m.position.copy(start).add(end).multiplyScalar(0.5);
    m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), end.sub(start).normalize()); return m;
  }
  // Cross sections are [z, centre height, half width, half height].
  function shellLoft(parent: THREE.Object3D, material: THREE.Material, sections: number[][]) {
    const vertices: number[] = [], faces: number[] = [], sides = 24;
    for (const [z, y, w, h] of sections) for (let j = 0; j < sides; j++) {
      const a = j * Math.PI * 2 / sides;
      vertices.push(Math.cos(a) * w, y + Math.sin(a) * h, z);
    }
    for (let i = 0; i < sections.length - 1; i++) for (let j = 0; j < sides; j++) {
      const a = i * sides + j, b = i * sides + (j + 1) % sides;
      faces.push(a, b, a + sides, b, b + sides, a + sides);
    }
    const geo = new THREE.BufferGeometry(); geo.setIndex(faces);
    geo.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3)); geo.computeVertexNormals();
    return mesh(parent, geo, material);
  }
  const wheels: THREE.Group[] = [];
  for (const z of [-0.72, 0.75]) {
    const w = new THREE.Group(); w.position.set(0, 0.32, z); lean.add(w); wheels.push(w);
    const width = z < 0 ? 0.115 : 0.085;
    const tire = mesh(w, new THREE.TorusGeometry(0.247, 0.073, 12, 32), rubber);
    tire.rotation.y = Math.PI / 2; tire.scale.z = width / 0.073;
    const rim = mesh(w, new THREE.TorusGeometry(0.18, 0.018, 8, 24), gold); rim.rotation.y = Math.PI / 2;
    for (let i = 0; i < 6; i++) {
      const a = i * Math.PI / 3;
      rod(w, gold, [0, 0, 0], [0, Math.cos(a) * 0.18, Math.sin(a) * 0.18], 0.012);
    }
    const disc = mesh(w, new THREE.CylinderGeometry(0.13, 0.13, 0.018, 24), metal, 0.04, 0, 0);
    disc.rotation.z = Math.PI / 2;
  }
  rod(lean, metal, [0, 0.32, -0.72], [0, 0.55, -0.08], 0.045);
  for (const x of [-0.07, 0.07]) {
    rod(lean, gold, [x, 0.32, 0.75], [x, 0.91, 0.49], 0.025);
    rod(lean, carbon, [x, 0.5, -0.45], [x, 0.8, 0.28], 0.035);
  }
  oval(lean, metal, 0, 0.48, 0.03, 0.18, 0.19, 0.24);
  shellLoft(lean, shell, [
    [-0.45,0.65,0.12,0.11],[-0.24,0.69,0.19,0.19],[0.03,0.70,0.23,0.24],
    [0.28,0.72,0.25,0.25],[0.48,0.75,0.26,0.23],[0.67,0.77,0.22,0.16],
    [0.83,0.75,0.14,0.095],[0.94,0.72,0.025,0.025]
  ]);
  shellLoft(lean, shell, [[-0.92,0.91,0.025,0.025],[-0.78,0.91,0.11,0.055],
    [-0.58,0.88,0.17,0.09],[-0.36,0.85,0.16,0.07],[-0.25,0.85,0.12,0.035]]);
  const screen = oval(lean, visor, 0, 0.95, 0.55, 0.145, 0.045, 0.20);
  screen.rotation.x = -0.45;
  rod(lean, metal, [0.16,0.39,-0.20], [0.20,0.51,-0.67], 0.038);
  rod(lean, carbon, [0.20,0.51,-0.58], [0.20,0.57,-0.83], 0.06);
  oval(lean, carbon, 0, 0.88, -0.26, 0.15, 0.06, 0.24);
  for (const x of [-0.18, 0.18]) {
    const fair = oval(lean, shell, x, 0.57, 0.17, 0.075, 0.19, 0.42);
    fair.rotation.x = -0.2;
    const stripeMesh = oval(lean, stripe, x * 1.32, 0.65, 0.19, 0.013, 0.045, 0.28);
    stripeMesh.rotation.x = -0.25;
    rod(lean, carbon, [x, 0.77, 0.45], [x * 1.9, 0.87, 0.4], 0.02);
    rod(lean, metal, [x, 0.38, -0.12], [x * 1.25, 0.39, -0.65], 0.035);
  }
  rod(lean, carbon, [-0.34, 0.91, 0.39], [0.34, 0.91, 0.39], 0.022);
  const rider = new THREE.Group(); rider.position.set(0, 0.9, -0.28); lean.add(rider);
  const torso = oval(rider, suit, 0, 0.18, 0.13, 0.19, 0.17, 0.33); torso.rotation.x = -0.28;
  oval(rider, shell, 0, 0.35, 0.4, 0.135, 0.145, 0.16);
  oval(rider, visor, 0, 0.36, 0.512, 0.122, 0.064, 0.065);
  oval(rider, stripe, 0, 0.485, 0.40, 0.035, 0.018, 0.12);
  oval(rider, suit, 0, 0.23, 0.19, 0.215, 0.12, 0.17);
  for (const side of [-1, 1]) {
    rod(rider, suit, [side * 0.16, 0.21, 0.23], [side * 0.24, 0.07, 0.39], 0.06);
    rod(rider, suit, [side * 0.24, 0.07, 0.39], [side * 0.30, 0.01, 0.65], 0.048);
    oval(rider, rubber, side * 0.30, 0.01, 0.65, 0.055, 0.05, 0.07);
    rod(rider, suit, [side * 0.12, 0, 0], [side * 0.23, -0.22, 0.19], 0.084);
    rod(rider, suit, [side * 0.23, -0.22, 0.19], [side * 0.19, -0.47, 0.08], 0.06);
    oval(rider, rubber, side * 0.19, -0.49, 0.14, 0.065, 0.06, 0.14);
  }
  return { root, lean, rider, wheels };
}
