import * as THREE from "three";

const MAX_PARTICLES = 900;

export class VictoryFireworks {
  readonly points: THREE.Points;
  private readonly positions = new Float32Array(MAX_PARTICLES * 3);
  private readonly velocities = new Float32Array(MAX_PARTICLES * 3);
  private readonly colors = new Float32Array(MAX_PARTICLES * 3);
  private readonly lives = new Float32Array(MAX_PARTICLES);
  private readonly maxLives = new Float32Array(MAX_PARTICLES);
  private cursor = 0;
  private launchCooldown = 0;
  private active = false;

  constructor() {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.BufferAttribute(this.positions, 3));
    geometry.setAttribute("color", new THREE.BufferAttribute(this.colors, 3));
    const material = new THREE.PointsMaterial({
      size: 0.16,
      vertexColors: true,
      transparent: true,
      opacity: 1,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.points = new THREE.Points(geometry, material);
    this.points.name = "VictoryFireworks";
    this.points.frustumCulled = false;
  }

  start(origin: THREE.Vector3): void {
    this.active = true;
    this.launchCooldown = 0;
    this.origin.copy(origin);
  }

  private readonly origin = new THREE.Vector3();

  stop(): void {
    this.active = false;
    this.launchCooldown = 0;
  }

  step(dt: number): void {
    if (!this.active && this.lives.every((life) => life <= 0)) return;
    if (this.active) {
      this.launchCooldown -= dt;
      if (this.launchCooldown <= 0) {
        this.launchCooldown = 0.55 + Math.random() * 0.55;
        const offset = (Math.random() - 0.5) * 18;
        const target = this.origin.clone().add(new THREE.Vector3(offset, 10 + Math.random() * 10, -8 - Math.random() * 12));
        this.burst(target, this.cursor % 3);
      }
    }

    for (let i = 0; i < MAX_PARTICLES; i++) {
      if (this.lives[i] <= 0) continue;
      this.lives[i] -= dt;
      if (this.lives[i] <= 0) {
        this.positions[i * 3 + 1] = -1000;
        continue;
      }
      const p = i * 3;
      this.velocities[p + 1] -= 3.2 * dt;
      this.positions[p] += this.velocities[p] * dt;
      this.positions[p + 1] += this.velocities[p + 1] * dt;
      this.positions[p + 2] += this.velocities[p + 2] * dt;
      const fade = THREE.MathUtils.clamp(this.lives[i] / this.maxLives[i], 0, 1);
      this.colors[p] *= 0.985 + fade * 0.012;
      this.colors[p + 1] *= 0.985 + fade * 0.012;
      this.colors[p + 2] *= 0.985 + fade * 0.012;
    }
    (this.points.geometry.attributes.position as THREE.BufferAttribute).needsUpdate = true;
    (this.points.geometry.attributes.color as THREE.BufferAttribute).needsUpdate = true;
  }

  private burst(center: THREE.Vector3, style: number): void {
    const palette = [
      new THREE.Color(1.0, 0.08, 0.12),
      new THREE.Color(0.08, 0.28, 1.0),
      new THREE.Color(0.7, 0.12, 1.0),
    ];
    const particles = style === 2 ? 100 : 72;
    for (let i = 0; i < particles; i++) {
      const slot = this.cursor++ % MAX_PARTICLES;
      const p = slot * 3;
      let vx: number;
      let vy: number;
      let vz: number;
      if (style === 1) {
        const angle = (i / particles) * Math.PI * 2;
        const speed = 5 + Math.random() * 1.5;
        vx = Math.cos(angle) * speed;
        vy = Math.sin(angle) * speed;
        vz = (Math.random() - 0.5) * 1.2;
      } else {
        const theta = Math.random() * Math.PI * 2;
        const phi = Math.acos(2 * Math.random() - 1);
        const speed = style === 2 ? 3.8 + Math.random() * 4.2 : 5 + Math.random() * 5;
        vx = Math.sin(phi) * Math.cos(theta) * speed;
        vy = Math.cos(phi) * speed;
        vz = Math.sin(phi) * Math.sin(theta) * speed;
      }
      this.positions[p] = center.x;
      this.positions[p + 1] = center.y;
      this.positions[p + 2] = center.z;
      this.velocities[p] = vx;
      this.velocities[p + 1] = vy;
      this.velocities[p + 2] = vz;
      const color = palette[(i + style) % palette.length];
      this.colors[p] = color.r;
      this.colors[p + 1] = color.g;
      this.colors[p + 2] = color.b;
      this.maxLives[slot] = style === 2 ? 3.2 + Math.random() : 1.8 + Math.random();
      this.lives[slot] = this.maxLives[slot];
    }
  }

  dispose(): void {
    this.points.geometry.dispose();
    (this.points.material as THREE.Material).dispose();
  }
}
