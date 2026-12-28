import * as THREE from "three";
import { createGltfLoader } from "@/lib/render/gltf-loader";
import { loadVenueLayout } from "@/lib/render/venue-model";
import { venueModelFiles } from "@/lib/venue-models";
import { withBasePath } from "@/lib/base-path";
import type { RawTrackJson } from "@/lib/track-json";
import type { NetworkVehiclePacket } from "@/lib/net/wire";
import { BIKE_STEP, bikeAiInput, newBikeState, stepBike, type BikeInput, type BikeState } from "./bike-physics";
import { createBike } from "./bike-model";
import { bikeTrackSampler, makeFallbackRoad } from "./bike-track";

export interface BikeRemote { packet: NetworkVehiclePacket; received: number }
export interface BikeFrame {
  speed: number; gear: number; rpm: number; lean: number; lap: number; fallen: boolean;
  frontTemp: number; rearTemp: number;
}
export interface BikeSessionOptions {
  canvas: HTMLCanvasElement; raw: RawTrackJson; trackId: string; paint: number; ai: number;
  input: () => BikeInput;
  remotes: Map<string, BikeRemote>;
  frame: (frame: BikeFrame) => void;
  network: (packet: Omit<NetworkVehiclePacket, "peerId" | "timestampMs">) => void;
}
export function startBikeSession(opts: BikeSessionOptions) {
  const track = bikeTrackSampler(opts.raw);
  const renderer = new THREE.WebGLRenderer({ canvas: opts.canvas, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.75));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0xa8c4dc); scene.fog = new THREE.FogExp2(0xa8c4dc, 0.0008);
  scene.add(new THREE.HemisphereLight(0xe9f3ff, 0x77705c, 2.0));
  const sun = new THREE.DirectionalLight(0xffe6c5, 2.6); sun.position.set(90, 180, 80); scene.add(sun);
  const road = makeFallbackRoad(track.samples); scene.add(road);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(30000, 30000), new THREE.MeshStandardMaterial({ color: 0x526343, roughness: 1 }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = Math.min(...track.samples.map(s => s.p[1])) - 2;
  scene.add(ground);
  let alive = true;
  const disposeObject = (obj: THREE.Object3D) => {
    const textures = new Set<THREE.Texture>();
    obj.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      m.geometry.dispose();
      for (const mat of Array.isArray(m.material) ? m.material : [m.material]) {
        for (const value of Object.values(mat)) if (value instanceof THREE.Texture) textures.add(value);
        mat.dispose();
      }
    });
    for (const texture of textures) texture.dispose();
  };
  // Use the same circuit model loader as the car simulator. The sampled road remains available on failure.
  const url = opts.raw.metadata.mesh?.url;
  const split = venueModelFiles(opts.trackId);
  const own = () => url ? createGltfLoader().loadAsync(withBasePath(url)).then(g => g.scene) : Promise.reject(new Error("No model"));
  const load = split ? loadVenueLayout(withBasePath(split.layoutUrl), withBasePath(split.sharedUrl)).catch(own) : own();
  load.then(model => {
    if (!alive) { disposeObject(model); return; }
    scene.add(model); road.visible = false; ground.visible = false;
  }).catch(() => { /* keep the sampled circuit */ });
  const player = newBikeState(), playerModel = createBike(opts.paint); scene.add(playerModel.root);
  const opponents = Array.from({ length: opts.ai }, (_, i) => {
    const state = newBikeState(); state.s = -(i + 1) * 12; state.offset = i % 2 ? 2 : -2;
    const model = createBike((i + 1) % 4); scene.add(model.root); return { state, model };
  });
  const peers = new Map<string, ReturnType<typeof createBike>>();
  const up = new THREE.Vector3(0, 1, 0), camera = new THREE.PerspectiveCamera(65, 1, 0.1, 12000);
  const cameraTarget = new THREE.Vector3(), cameraPosition = new THREE.Vector3();
  function pose(state: BikeState, model: ReturnType<typeof createBike>) {
    const a = track.at(state.s), yaw = a.yaw + state.headingError;
    model.root.position.copy(a.p).add(new THREE.Vector3(Math.cos(a.yaw) * state.offset, 0.015 - Math.sin(a.bank) * state.offset, -Math.sin(a.yaw) * state.offset));
    model.root.quaternion.setFromAxisAngle(up, yaw)
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1,0,0), a.pitch))
      .multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0,0,1), -a.bank));
    model.lean.rotation.z = -state.lean - (state.fallen > 0 ? Math.min(1, state.fallen * 2) * 0.9 : 0);
    model.rider.rotation.z = -state.rider;
    model.wheels[0].rotation.x = state.spin; model.wheels[1].rotation.x = state.spin;
    model.wheels[0].position.y = 0.32 + state.shock;
    model.wheels[1].position.y = 0.32 + state.fork;
    return yaw;
  }
  let raf = 0, last = performance.now(), accumulator = 0, lastHud = 0, steer = 0, cameraReady = false;
  const resize = () => {
    const w = opts.canvas.clientWidth, h = opts.canvas.clientHeight;
    if (!w || !h) return;
    renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix();
  };
  const observer = new ResizeObserver(resize); observer.observe(opts.canvas); resize();
  function render(now: number) {
    accumulator += Math.min(0.1, Math.max(0, (now - last) / 1000)); last = now;
    while (accumulator >= BIKE_STEP) {
      const input = opts.input();
      steer += (input.steer * 0.82 - steer) * (1 - Math.exp(-7 * BIKE_STEP));
      stepBike(player, { ...input, steer }, track.curvature(player.s), track.at(player.s).width, BIKE_STEP);
      for (const ai of opponents) {
        const b = ai.state, k = track.curvature(b.s);
        const ahead = track.curvature(b.s + Math.max(8, b.speed * 0.25));
        let lane = opponents.indexOf(ai) % 2 ? 1.6 : -1.6;
        let target = track.targetSpeed(b.s);
        for (const other of [player, ...opponents.map(o => o.state)]) {
          if (other === b || other.fallen > 0) continue;
          const gap = ((other.s - b.s) % track.length + track.length) % track.length;
          if (gap < Math.max(14, b.speed * 0.6) && Math.abs(other.offset - lane) < 1.3) {
            lane = other.offset >= 0 ? -2.2 : 2.2;
            if (Math.abs(other.offset - lane) < 1.3) target = Math.min(target, other.speed + Math.max(0, gap - 4) * 0.6);
          }
        }
        const width = track.at(b.s).width;
        lane = Math.max(-width * 0.7, Math.min(width * 0.7, lane));
        stepBike(b, bikeAiInput(b, (k + ahead) * 0.5, ahead, target, lane), k, width, BIKE_STEP);
      }
      const field = [player, ...opponents.map(o => o.state)];
      for (let i = 0; i < field.length; i++) for (let j = i + 1; j < field.length; j++) {
        const a = field[i], b = field[j];
        const gap = Math.abs(((a.s - b.s + track.length * 1.5) % track.length) - track.length / 2);
        const side = a.offset - b.offset;
        if (a.fallen || b.fallen || gap > 1.4 || Math.abs(side) > 0.55) continue;
        const direction = side >= 0 ? 1 : -1;
        a.offset += direction * 0.05; b.offset -= direction * 0.05;
        const impact = Math.abs(a.speed - b.speed);
        a.speed *= 0.995; b.speed *= 0.995;
        if (impact > 12) { a.fallen = 2.5; b.fallen = 2.5; }
      }
      accumulator -= BIKE_STEP;
    }
    const yaw = pose(player, playerModel);
    for (const ai of opponents) pose(ai.state, ai.model);
    for (const [id, remote] of opts.remotes) {
      if (now - remote.received > 3000) { opts.remotes.delete(id); continue; }
      let model = peers.get(id);
      if (!model) {
        const paint = Number(remote.packet.liveryId?.split(":")[1] ?? 0);
        model = createBike(Number.isInteger(paint) && paint >= 0 && paint < 4 ? paint : 0);
        peers.set(id, model); scene.add(model.root);
        model.root.position.fromArray(remote.packet.pos);
      }
      model.root.position.lerp(new THREE.Vector3(...remote.packet.pos), 0.22);
      model.root.quaternion.slerp(new THREE.Quaternion(...remote.packet.quat), 0.22);
    }
    for (const [id, model] of peers) if (!opts.remotes.has(id)) { scene.remove(model.root); disposeObject(model.root); peers.delete(id); }
    const q = playerModel.root.quaternion.clone().multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -player.lean));
    opts.network({
      driverCode: "BIK", teamColorHex: "#d7162c", liveryId: "bike:" + opts.paint,
      trackId: opts.trackId, pos: playerModel.root.position.toArray() as [number,number,number],
      quat: q.toArray() as [number,number,number,number], linVel: [Math.sin(yaw)*player.speed,0,Math.cos(yaw)*player.speed],
      angVel: [0,0,0], steerAngle: player.lean, wheelRPMs: [0,0,0,0],
      throttle: opts.input().throttle, brake: opts.input().frontBrake, trackS: player.s, speedKmh: player.speed * 3.6
    });
    cameraPosition.copy(playerModel.root.position).add(new THREE.Vector3(-Math.sin(yaw)*3.8, 1.65, -Math.cos(yaw)*3.8));
    if (!cameraReady) { camera.position.copy(cameraPosition); cameraReady = true; }
    else camera.position.lerp(cameraPosition, 1 - Math.exp(-10 / 60));
    cameraTarget.copy(playerModel.root.position).add(new THREE.Vector3(Math.sin(yaw)*2, 0.85, Math.cos(yaw)*2));
    camera.up.set(0,1,0); camera.lookAt(cameraTarget);
    renderer.render(scene, camera);
    if (now - lastHud > 100) {
      lastHud = now; opts.frame({ speed: player.speed*3.6, gear: player.gear, rpm: player.rpm,
        lean: player.lean * 180 / Math.PI, lap: Math.max(1, Math.floor(player.distance / track.length) + 1),
        fallen: player.fallen > 0, frontTemp: player.frontTemp, rearTemp: player.rearTemp });
    }
    raf = requestAnimationFrame(render);
  }
  raf = requestAnimationFrame(render);
  return () => {
    alive = false; cancelAnimationFrame(raf); observer.disconnect();
    disposeObject(scene); renderer.dispose();
  };
}
