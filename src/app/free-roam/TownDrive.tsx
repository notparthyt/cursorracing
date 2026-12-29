"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { CARS } from "@/lib/cars/car-registry";
import { withBasePath } from "@/lib/base-path";
import { loadPlayerSettings } from "@/lib/settings/player-settings";
import { addTownRoadSnow, createSnowfall } from "@/lib/render/winter-snow";
import {
  buildTownRoadRoutes,
  damageFromImpact,
  enginePowerFactor,
  sampleTownRoad,
  trafficCountForLevel,
  TRAFFIC_LEVELS,
  type TownRoadRoute,
  type TrafficLevel,
  townEventDistanceReward,
  townEventDuration,
  type TownEventMode,
} from "@/lib/free-roam/town-systems";

const driveable = CARS.filter((car) => car.modelUrl);
const driveKeys = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"]);
const PAINTS = [0xe04636, 0x235c9a, 0xd6a52d, 0x3b795d, 0x9b4b70, 0xd6dce2, 0x59636b, 0xeee9dc];
const BEST_SPRINT_KEY = "cursorracing.free-roam.town-big.best-sprint-m";

interface TrafficAgent {
  route: TownRoadRoute;
  distance: number;
  direction: 1 | -1;
  speed: number;
  group: THREE.Group;
  lastImpactAt: number;
}

interface SprintRun {
  mode: TownEventMode;
  remaining: number;
  distanceM: number;
  topSpeedKmh: number;
  clean: boolean;
}

interface DriveSnapshot {
  speedKmh: number;
  damage: number;
  sprintRemaining: number;
  sprintMeters: number;
  sprintTopSpeed: number;
}

const initialSnapshot: DriveSnapshot = { speedKmh: 0, damage: 0, sprintRemaining: 0, sprintMeters: 0, sprintTopSpeed: 0 };

export default function TownDrive() {
  const mount = useRef<HTMLDivElement>(null);
  const speedDisplay = useRef<HTMLOutputElement>(null);
  const [choice, select] = useState("bugatti-bolide");
  const [status, report] = useState("Loading TownBig…");
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [traffic, setTraffic] = useState<TrafficLevel>("normal");
  const [damageEnabled, setDamageEnabled] = useState(true);
  const [sprintActive, setSprintActive] = useState(false);
  const [bestSprint, setBestSprint] = useState(0);
  const [snapshot, setSnapshot] = useState(initialSnapshot);
  const trafficRef = useRef<TrafficLevel>(traffic);
  const damageEnabledRef = useRef(damageEnabled);
  const sprintRef = useRef<SprintRun | null>(null);
  const resetRequestRef = useRef(false);

  useEffect(() => {
    trafficRef.current = traffic;
  }, [traffic]);
  useEffect(() => {
    damageEnabledRef.current = damageEnabled;
  }, [damageEnabled]);
  useEffect(() => {
    try {
      const value = Number(localStorage.getItem(BEST_SPRINT_KEY));
      if (Number.isFinite(value) && value > 0) setBestSprint(value);
    } catch {
      // Private browsing can deny storage. The event still works for this visit.
    }
  }, []);

  const toggleEvent = (mode?: TownEventMode) => {
    if (sprintRef.current) {
      const run = sprintRef.current;
      const distance = townEventDistanceReward(run.mode, run.distanceM, run.clean);
      if (run.mode === "sprint") setBestSprint((current) => {
        const next = Math.max(current, distance);
        try {
          localStorage.setItem(BEST_SPRINT_KEY, String(next));
        } catch {
          // Keep the current best in memory if storage is unavailable.
        }
        return next;
      });
      sprintRef.current = null;
      setSprintActive(false);
      report(run.mode === "sprint" ? `Street sprint saved · ${distance} m` : `Clean run ${run.clean ? "complete" : "ended with contact"} · ${distance} m`);
      return;
    }
    if (!mode) return;
    sprintRef.current = { mode, remaining: townEventDuration(mode), distanceM: 0, topSpeedKmh: 0, clean: true };
    setSprintActive(true);
    setQuickMenuOpen(false);
    report(mode === "sprint" ? "Street sprint started · cover as much road as you can in 30 seconds" : "Clean run started · cover distance for 60 seconds without contact");
  };

  useEffect(() => {
    const host = mount.current;
    const car = driveable.find((item) => item.id === choice);
    if (!host || !car?.modelUrl) return;
    let disposed = false;
    let snowBanks: THREE.Group | null = null;
    let snowfall: ReturnType<typeof createSnowfall> = null;
    const scene = new THREE.Scene();
    const quality = loadPlayerSettings().graphics.quality;
    const sky = 0xbed8e5;
    scene.background = new THREE.Color(sky);
    scene.fog = new THREE.Fog(sky, 220, 900);
    const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 1400);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5));
    host.append(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xfffaf2, 0x87988b, 2));
    const sun = new THREE.DirectionalLight(0xfff2d7, 2.2);
    sun.position.set(3, 6, -2);
    scene.add(sun);
    const resize = new ResizeObserver(() => {
      if (host.clientWidth <= 0 || host.clientHeight <= 0) return;
      renderer.setSize(host.clientWidth, host.clientHeight);
      camera.aspect = host.clientWidth / host.clientHeight;
      camera.updateProjectionMatrix();
    });
    resize.observe(host);
    const held = new Set<string>();
    const input = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLButtonElement) return;
      if (event.code === "KeyQ" || event.code === "Tab") {
        event.preventDefault();
        if (event.type === "keydown" && !event.repeat) setQuickMenuOpen((open) => !open);
        return;
      }
      if (event.code === "Escape") {
        if (event.type === "keydown") setQuickMenuOpen(false);
        return;
      }
      if (event.code === "KeyR") {
        if (event.type === "keydown" && !event.repeat) resetRequestRef.current = true;
        return;
      }
      if (!driveKeys.has(event.code)) return;
      event.preventDefault();
      if (event.type === "keydown") held.add(event.code);
      else held.delete(event.code);
    };
    const clear = () => held.clear();
    window.addEventListener("keydown", input);
    window.addEventListener("keyup", input);
    window.addEventListener("blur", clear);
    const abort = new AbortController();
    report("Loading TownBig…");

    async function start() {
      const response = await fetch(withBasePath("/free-roam/town-big.json"), { signal: abort.signal });
      if (!response.ok) throw Error("TownBig road data could not be loaded.");
      const roads: number[][][] = await response.json();
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      const loadedCar = await loader.loadAsync(withBasePath(car!.modelUrl!));
      const model = loadedCar.scene;
      if (disposed) {
        release(model);
        return;
      }
      scene.add(model);
      const surface = new THREE.MeshStandardMaterial({ color: 0x43474b, roughness: 1, side: THREE.DoubleSide });
      const stripe = new THREE.LineBasicMaterial({ color: 0xe8e3bb });
      const lines: number[] = [];
      const tiles = new Map<string, THREE.Mesh[]>();
      let lowestRoadY = Infinity;
      for (const road of roads) {
        const vertices = road.flat();
        for (const pair of road) for (let i = 1; i < pair.length; i += 3) lowestRoadY = Math.min(lowestRoadY, pair[i]);
        const indices: number[] = [];
        for (let i = 1; i < road.length; i++) {
          const j = i * 2;
          indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
          if (i % 2 === 1) {
            for (const point of [road[i - 1], road[i]]) lines.push((point[0] + point[3]) * 0.5, point[1] + 0.025, (point[2] + point[5]) * 0.5);
          }
        }
        const geometry = new THREE.BufferGeometry();
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(vertices, 3));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        const mesh = new THREE.Mesh(geometry, surface);
        scene.add(mesh);
        const bounds = geometry.boundingBox!;
        for (let x = Math.floor(bounds.min.x / 32); x <= Math.floor(bounds.max.x / 32); x++) {
          for (let z = Math.floor(bounds.min.z / 32); z <= Math.floor(bounds.max.z / 32); z++) {
            const key = `${x},${z}`;
            const bin = tiles.get(key) ?? [];
            bin.push(mesh);
            tiles.set(key, bin);
          }
        }
      }
      snowBanks = addTownRoadSnow(scene, roads, quality);
      snowfall = createSnowfall(quality);
      if (snowfall) scene.add(snowfall.group);
      const marks = new THREE.BufferGeometry();
      marks.setAttribute("position", new THREE.Float32BufferAttribute(lines, 3));
      scene.add(new THREE.LineSegments(marks, stripe));
      const terrain = new THREE.Mesh(new THREE.PlaneGeometry(5000, 5000), new THREE.MeshStandardMaterial({ color: 0x627b54 }));
      terrain.rotation.x = -Math.PI / 2;
      terrain.position.y = Number.isFinite(lowestRoadY) ? lowestRoadY - 1 : 0;
      scene.add(terrain);

      const firstRoad = roads.find((road) => road.length >= 4);
      if (!firstRoad) throw Error("TownBig has no drivable roads.");
      const origin = firstRoad[2];
      const next = firstRoad[3];
      let yaw = 0;
      let speed = 0;
      let damage = 0;
      let hudAt = 0;
      let collisionAt = 0;
      const routes = buildTownRoadRoutes(roads, 70);
      const orderedRoutes = [...routes].sort((a, b) => {
        const near = (route: TownRoadRoute) => {
          const first = route.points[0];
          const last = route.points[route.points.length - 1];
          return Math.min(Math.hypot(first.x - origin[0], first.z - origin[2]), Math.hypot(last.x - origin[0], last.z - origin[2]));
        };
        return near(a) - near(b);
      });
      const trafficAgents: TrafficAgent[] = [];
      const trafficPaints = PAINTS.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.48, metalness: 0.12 }));
      const trafficGlass = new THREE.MeshStandardMaterial({ color: 0x18222a, roughness: 0.2, metalness: 0.15 });
      const trafficRubber = new THREE.MeshStandardMaterial({ color: 0x121416, roughness: 0.9 });
      const trafficLamp = new THREE.MeshStandardMaterial({ color: 0xffe7a5, emissive: 0xffba54, emissiveIntensity: 0.7 });
      const trafficTail = new THREE.MeshStandardMaterial({ color: 0xf14446, emissive: 0x7f1015, emissiveIntensity: 0.4 });
      const bodyGeometry = new THREE.BoxGeometry(1.85, 0.55, 4.3);
      const cabinGeometry = new THREE.BoxGeometry(1.5, 0.62, 2.1);
      const wheelGeometry = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 12);
      const lampGeometry = new THREE.BoxGeometry(0.34, 0.15, 0.08);
      const trafficCount = Math.min(16, orderedRoutes.length);
      for (let i = 0; i < trafficCount; i++) {
        const route = orderedRoutes[(i * 7) % orderedRoutes.length];
        const group = new THREE.Group();
        const body = new THREE.Mesh(bodyGeometry, trafficPaints[i % trafficPaints.length]);
        body.position.y = 0.76;
        group.add(body);
        const cabin = new THREE.Mesh(cabinGeometry, trafficGlass);
        cabin.position.set(0, 1.3, -0.2);
        group.add(cabin);
        for (const x of [-0.94, 0.94]) for (const z of [-1.34, 1.34]) {
          const wheel = new THREE.Mesh(wheelGeometry, trafficRubber);
          wheel.rotation.z = Math.PI / 2;
          wheel.position.set(x, 0.42, z);
          group.add(wheel);
        }
        for (const x of [-0.63, 0.63]) {
          const headlamp = new THREE.Mesh(lampGeometry, trafficLamp);
          headlamp.position.set(x, 0.78, 2.18);
          group.add(headlamp);
          const tailLamp = new THREE.Mesh(lampGeometry, trafficTail);
          tailLamp.position.set(x, 0.78, -2.18);
          group.add(tailLamp);
        }
        scene.add(group);
        const distance = ((i + 1) / (trafficCount + 1)) * route.length;
        trafficAgents.push({ route, distance, direction: i % 2 === 0 ? 1 : -1, speed: 8 + (i % 5) * 1.8, group, lastImpactAt: -Infinity });
      }

      const reset = () => {
        model.position.set((origin[0] + origin[3]) * 0.5, origin[1], (origin[2] + origin[5]) * 0.5);
        yaw = Math.atan2(next[0] + next[3] - origin[0] - origin[3], next[2] + next[5] - origin[2] - origin[5]);
        speed = 0;
        damage = 0;
        sprintRef.current = null;
        setSprintActive(false);
        setSnapshot((current) => ({ ...current, damage: 0, speedKmh: 0, sprintRemaining: 0, sprintMeters: 0, sprintTopSpeed: 0 }));
      };
      reset();
      const ray = new THREE.Raycaster(undefined, new THREE.Vector3(0, -1, 0), 0, 6);
      const chase = new THREE.Vector3();
      let last = performance.now();
      let firstFrame = true;
      let snapshotAt = 0;
      report("");
      renderer.setAnimationLoop((now) => {
        const dt = Math.min(0.05, (now - last) / 1000);
        last = now;
        snowfall?.update(camera);
        if (resetRequestRef.current) {
          resetRequestRef.current = false;
          reset();
          report("Car reset · damage repaired");
        }
        const activeTraffic = trafficCountForLevel(trafficRef.current, routes.length);
        for (let i = 0; i < trafficAgents.length; i++) {
          const agent = trafficAgents[i];
          agent.group.visible = i < activeTraffic;
          if (!agent.group.visible) continue;
          const step = agent.speed * dt;
          agent.distance += step * agent.direction;
          if (agent.distance > agent.route.length) {
            agent.distance = agent.route.length;
            agent.direction = -1;
          } else if (agent.distance < 0) {
            agent.distance = 0;
            agent.direction = 1;
          }
          const point = sampleTownRoad(agent.route, agent.distance, agent.direction);
          agent.group.position.set(point.x, point.y, point.z);
          agent.group.rotation.y = point.yaw;
        }

        const forward = held.has("KeyW") || held.has("ArrowUp");
        const back = held.has("KeyS") || held.has("ArrowDown");
        const throttle = forward ? 1 : back ? -1 : 0;
        const power = enginePowerFactor(damage);
        const acceleration = throttle > 0 ? 9 * power : throttle < 0 ? (speed > 0 ? -16 : -4) : 0;
        speed = THREE.MathUtils.clamp(speed + acceleration * dt, -8, 55 * power);
        speed *= Math.exp(-dt * (forward || back ? 0.09 : 0.6));
        const steer = Number(held.has("KeyA") || held.has("ArrowLeft")) - Number(held.has("KeyD") || held.has("ArrowRight"));
        yaw += steer * dt * speed / (3 + Math.abs(speed) * 0.65);
        const previousX = model.position.x;
        const previousZ = model.position.z;
        let x = previousX + Math.sin(yaw) * speed * dt;
        let z = previousZ + Math.cos(yaw) * speed * dt;
        ray.ray.origin.set(x, model.position.y + 3, z);
        const nearbyRoads = tiles.get(`${Math.floor(x / 32)},${Math.floor(z / 32)}`) ?? [];
        const ground = ray.intersectObjects(nearbyRoads, false)[0];
        let collided = false;
        if (!ground) {
          if (sprintRef.current?.mode === "clean-run") sprintRef.current.clean = false;
          if (Math.abs(speed) > 5 && damageEnabledRef.current && now - collisionAt > 800) {
            const hit = damageFromImpact(Math.abs(speed) * 0.22, true);
            damage = Math.min(100, damage + hit);
            collisionAt = now;
            report(hit ? `Road-edge contact · ${hit}% damage` : "Road edge · steer back onto the asphalt");
          }
          speed *= 0.15;
          x = previousX;
          z = previousZ;
        } else {
          for (const agent of trafficAgents) {
            if (!agent.group.visible || Math.hypot(x - agent.group.position.x, z - agent.group.position.z) > 2.7) continue;
            collided = true;
            if (sprintRef.current?.mode === "clean-run") sprintRef.current.clean = false;
            x = previousX;
            z = previousZ;
            if (now - agent.lastImpactAt > 900) {
              const hit = damageFromImpact(speed - agent.speed * agent.direction, damageEnabledRef.current);
              damage = Math.min(100, damage + hit);
              agent.lastImpactAt = now;
              collisionAt = now;
              speed *= -0.12;
              report(hit ? `Traffic impact · ${hit}% damage` : "Traffic contact · slow down and give room");
            } else speed *= 0.25;
            break;
          }
          model.position.set(x, ground.point.y + 0.015, z);
        }
        model.rotation.y = yaw;
        const run = sprintRef.current;
        if (run) {
          run.remaining = Math.max(0, run.remaining - dt);
          if (!collided && ground) run.distanceM += Math.abs(speed) * dt;
          run.topSpeedKmh = Math.max(run.topSpeedKmh, Math.abs(speed) * 3.6);
          if (run.remaining <= 0) {
            const result = townEventDistanceReward(run.mode, run.distanceM, run.clean);
            if (run.mode === "sprint") setBestSprint((current) => {
              const nextBest = Math.max(current, result);
              try {
                localStorage.setItem(BEST_SPRINT_KEY, String(nextBest));
              } catch {
                // The current visit keeps its best even without browser storage.
              }
              return nextBest;
            });
            sprintRef.current = null;
            setSprintActive(false);
            report(run.mode === "sprint" ? `Street sprint complete · ${result} m · peak ${Math.round(run.topSpeedKmh)} km/h` : `Clean run ${run.clean ? "complete" : "failed"} · ${result} m`);
          }
        }
        chase.set(x - 8 * Math.sin(yaw), model.position.y + 3.4, z - 8 * Math.cos(yaw));
        camera.position.lerp(chase, firstFrame ? 1 : 1 - Math.exp(-dt * 8));
        firstFrame = false;
        camera.lookAt(x, model.position.y + 1, z);
        const speedKmh = Math.round(Math.abs(speed) * 3.6);
        if (speedDisplay.current) speedDisplay.current.value = `${speedKmh} km/h`;
        if (now - snapshotAt > 180) {
          snapshotAt = now;
          const active = sprintRef.current;
          setSnapshot({
            speedKmh,
            damage: Math.round(damage),
            sprintRemaining: active?.remaining ?? 0,
            sprintMeters: Math.round(active?.distanceM ?? 0),
            sprintTopSpeed: Math.round(active?.topSpeedKmh ?? 0),
          });
        }
        renderer.render(scene, camera);
      });
    }

    void start().catch((error: unknown) => {
      if (!disposed && !(error instanceof DOMException && error.name === "AbortError")) report(error instanceof Error ? error.message : String(error));
    });
    return () => {
      disposed = true;
      abort.abort();
      renderer.setAnimationLoop(null);
      if (snowBanks) {
        scene.remove(snowBanks);
        release(snowBanks);
      }
      if (snowfall) {
        scene.remove(snowfall.group);
        snowfall.dispose();
      }
      resize.disconnect();
      window.removeEventListener("keydown", input);
      window.removeEventListener("keyup", input);
      window.removeEventListener("blur", clear);
      release(scene);
      renderer.dispose();
      renderer.domElement.remove();
    };
  }, [choice]);

  return (
    <main className="relative flex h-dvh flex-col overflow-hidden bg-[#101317] text-white">
      <header className="z-10 flex flex-wrap items-center gap-3 border-b border-white/10 bg-[#101317]/95 px-4 py-3 sm:gap-5 sm:px-6">
        <a href={withBasePath("/")} className="rounded px-2 py-1 text-sm font-semibold text-slate-300 hover:text-white">← Garage</a>
        <div className="min-w-0 flex-1">
          <h1 className="m-0 text-lg font-black tracking-[0.12em]">FREE ROAM <span className="font-medium tracking-normal text-slate-400">· TownBig</span></h1>
          <p className="m-0 text-xs text-slate-400">Street traffic, timed sprints, and repairable impact damage</p>
        </div>
        <label className="flex items-center gap-2 text-xs font-semibold text-slate-300">
          Car
          <select aria-label="Car" value={choice} onChange={(event) => select(event.target.value)} className="max-w-[190px] rounded-md border border-white/15 bg-[#20262d] px-2.5 py-2 text-sm text-white">
            {driveable.map((car) => <option key={car.id} value={car.id}>{car.title}</option>)}
          </select>
        </label>
        <output ref={speedDisplay} className="min-w-[6ch] text-right font-mono text-lg font-bold tabular-nums">0 km/h</output>
        <button type="button" onClick={() => setQuickMenuOpen((open) => !open)} aria-expanded={quickMenuOpen} className="rounded-md border border-red-500/60 bg-red-600 px-4 py-2 text-xs font-black tracking-wider hover:bg-red-500">
          QUICK MENU <kbd className="ms-2 rounded bg-black/25 px-1.5 py-0.5">Q</kbd>
        </button>
      </header>

      <div ref={mount} className="min-h-0 flex-1" />

      <div className="pointer-events-none absolute bottom-5 left-4 z-10 flex flex-wrap gap-2 sm:bottom-7 sm:left-6">
        <span className="rounded-md border border-white/10 bg-black/65 px-3 py-2 text-xs font-semibold backdrop-blur">
          TRAFFIC <b className="ms-1 uppercase text-cyan-300">{traffic}</b>
        </span>
        <span className="rounded-md border border-white/10 bg-black/65 px-3 py-2 text-xs font-semibold backdrop-blur">
          DAMAGE <b className={snapshot.damage >= 50 ? "ms-1 text-red-300" : "ms-1 text-emerald-300"}>{snapshot.damage}%</b>
        </span>
        {sprintActive ? (
          <span className="rounded-md border border-amber-300/35 bg-black/75 px-3 py-2 text-xs font-semibold tabular-nums text-amber-100 backdrop-blur">
            {sprintRef.current?.mode === "clean-run" ? "CLEAN RUN" : "SPRINT"} · {snapshot.sprintRemaining.toFixed(1)} s · {snapshot.sprintMeters} m · peak {snapshot.sprintTopSpeed} km/h
          </span>
        ) : null}
      </div>

      {status ? <div role="status" aria-live="polite" className="pointer-events-none absolute bottom-5 right-4 z-10 max-w-[min(440px,60vw)] rounded-md border border-white/10 bg-black/70 px-3 py-2 text-xs text-slate-100 backdrop-blur sm:bottom-7 sm:right-6">{status}</div> : null}

      {quickMenuOpen ? (
        <section aria-label="Free Roam quick menu" className="absolute right-4 top-[86px] z-20 w-[min(390px,calc(100vw-2rem))] rounded-xl border border-white/15 bg-[#11161deF] p-4 shadow-2xl backdrop-blur-xl sm:right-6 sm:top-[82px]">
          <div className="mb-3 flex items-start justify-between gap-4">
            <div>
              <p className="m-0 text-[11px] font-black tracking-[0.18em] text-red-400">DRIVE OPTIONS</p>
              <h2 className="mb-0 mt-1 text-xl font-black">Quick menu</h2>
            </div>
            <button type="button" onClick={() => setQuickMenuOpen(false)} className="rounded border border-white/15 px-2.5 py-1 text-xs text-slate-300 hover:text-white">Esc</button>
          </div>

          <div className="grid gap-3">
            <div className="rounded-lg border border-white/10 bg-white/[0.035] p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div><h3 className="m-0 text-sm font-bold">Street traffic</h3><p className="m-0 text-xs text-slate-400">Live cars follow TownBig road lanes</p></div>
                <strong className="text-xs uppercase text-cyan-300">{traffic}</strong>
              </div>
              <div className="grid grid-cols-4 gap-1.5">
                {TRAFFIC_LEVELS.map((level) => (
                  <button key={level} type="button" aria-pressed={traffic === level} onClick={() => setTraffic(level)} className={`rounded-md px-2 py-2 text-[11px] font-bold uppercase transition-colors ${traffic === level ? "bg-cyan-500 text-slate-950" : "bg-white/8 text-slate-300 hover:bg-white/15"}`}>
                    {level}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-white/[0.035] p-3">
              <div><h3 className="m-0 text-sm font-bold">Impact damage</h3><p className="m-0 text-xs text-slate-400">Impacts build damage and reduce engine power</p></div>
              <button type="button" aria-pressed={damageEnabled} onClick={() => setDamageEnabled((enabled) => !enabled)} className={`min-w-[74px] rounded-md px-3 py-2 text-xs font-black ${damageEnabled ? "bg-red-600 text-white" : "bg-white/10 text-slate-300"}`}>
                {damageEnabled ? "ON" : "OFF"}
              </button>
            </div>

            <div className="rounded-lg border border-white/10 bg-white/[0.035] p-3">
              <div className="mb-2 flex items-center justify-between gap-2">
                <div><h3 className="m-0 text-sm font-bold">Drive events</h3><p className="m-0 text-xs text-slate-400">Traffic stays live during both events</p></div>
                <span className="font-mono text-xs tabular-nums text-amber-200">Sprint best {bestSprint} m</span>
              </div>
              {sprintActive ? (
                <button type="button" onClick={() => toggleEvent()} className="w-full rounded-md bg-amber-300 px-3 py-2.5 text-xs font-black tracking-wide text-slate-950">FINISH CURRENT EVENT</button>
              ) : (
                <div className="grid grid-cols-2 gap-2">
                  <button type="button" onClick={() => toggleEvent("sprint")} className="rounded-md bg-white/10 px-2 py-2.5 text-[11px] font-black tracking-wide text-white hover:bg-white/15">30-SECOND SPRINT</button>
                  <button type="button" onClick={() => toggleEvent("clean-run")} className="rounded-md bg-white/10 px-2 py-2.5 text-[11px] font-black tracking-wide text-white hover:bg-white/15">60-SECOND CLEAN RUN</button>
                </div>
              )}
            </div>

            <button type="button" onClick={() => { resetRequestRef.current = true; setQuickMenuOpen(false); }} className="rounded-md border border-white/12 bg-white/7 px-3 py-2.5 text-left text-xs font-bold text-slate-200 hover:bg-white/12">
              Repair damage and reset to the TownBig start <span className="float-right font-mono text-slate-400">R</span>
            </button>
          </div>
          <p className="mb-0 mt-3 text-[11px] text-slate-500">WASD / arrows drive · Q opens this menu · R repairs and resets</p>
        </section>
      ) : null}
    </main>
  );
}

function release(root: THREE.Object3D) {
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh || object instanceof THREE.LineSegments)) return;
    object.geometry.dispose();
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      for (const value of Object.values(material)) if (value instanceof THREE.Texture) value.dispose();
      material.dispose();
    }
  });
}
