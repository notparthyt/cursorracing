"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { KTX2Loader } from "three/addons/loaders/KTX2Loader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { CARS } from "@/lib/cars/car-registry";
import { withBasePath } from "@/lib/base-path";
import { loadPlayerSettings } from "@/lib/settings/player-settings";
import { addTownRoadSnow, createSnowfall } from "@/lib/render/winter-snow";
import { TrafficSim, STEP_S } from "@/lib/traffic/sim";
import type { TrafficCar, TrafficKind } from "@/lib/traffic/car";
import { configureTownTraffic, createTrafficSimFromJson } from "@/lib/free-roam/town-traffic";
import type { RawTrackJson } from "@/lib/track-json";
import { getActiveTrackSource, setActiveTrack } from "@/lib/track-data";
import { attachCityScenery, resetCityScenery, updateCityScenery } from "@/lib/render/city-scenery";
import { DETAIL_LAYER } from "@/lib/render/layers";
import { buildTownStreetEvents } from "@/lib/free-roam/street-events";
import { StreetEventRules, type StreetEvent } from "@/lib/free-roam/street-event-rules";
import {
  buildTownRoadRoutes,
  damageFromImpact,
  enginePowerFactor,
  TRAFFIC_LEVELS,
  type TrafficLevel,
  townEventDistanceReward,
  townEventDuration,
  type TownEventMode,
} from "@/lib/free-roam/town-systems";

const driveable = CARS.filter((car) => car.modelUrl);
const driveKeys = new Set(["ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight", "KeyW", "KeyA", "KeyS", "KeyD"]);
const PAINTS = [0xe04636, 0x235c9a, 0xd6a52d, 0x3b795d, 0x9b4b70, 0xd6dce2, 0x59636b, 0xeee9dc];
const BEST_SPRINT_KEY = "cursorracing.free-roam.town13.best-sprint-m";
const BEST_STREET_SPRINT_KEY = "cursorracing.free-roam.town13.best-street-sprint-s";

interface TrafficVisual {
  group: THREE.Group;
  kind?: TrafficKind;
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
  const [status, report] = useState("Loading Town13 city…");
  const [quickMenuOpen, setQuickMenuOpen] = useState(false);
  const [traffic, setTraffic] = useState<TrafficLevel>("normal");
  const [damageEnabled, setDamageEnabled] = useState(true);
  const [sprintActive, setSprintActive] = useState(false);
  const [bestSprint, setBestSprint] = useState(0);
  const [streetMessage, setStreetMessage] = useState("");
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
    let ktx2Loader: KTX2Loader | null = null;
    let previousTrack: ReturnType<typeof getActiveTrackSource> | null = null;
    const scene = new THREE.Scene();
    const quality = loadPlayerSettings().graphics.quality;
    const sky = 0xbed8e5;
    scene.background = new THREE.Color(sky);
    scene.fog = new THREE.Fog(sky, 220, 900);
    const camera = new THREE.PerspectiveCamera(58, 1, 0.1, 1400);
    camera.layers.enable(DETAIL_LAYER);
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
    report("Loading Town13 city and traffic…");

    async function start() {
      const response = await fetch(withBasePath("/tracks/carla_town13_slice/track_data.json"), { signal: abort.signal });
      if (!response.ok) throw Error("Town13 track data could not be loaded.");
      const raw = await response.json() as RawTrackJson;
      previousTrack = getActiveTrackSource();
      setActiveTrack("carla_town13_slice", raw);
      const trafficResponse = await fetch(withBasePath(raw.traffic?.url ?? "/tracks/carla_town13_slice/traffic.json"), { signal: abort.signal });
      if (!trafficResponse.ok) throw Error("Town13 traffic network could not be loaded.");
      const trafficJson = await trafficResponse.json();
      ktx2Loader = new KTX2Loader().setTranscoderPath(withBasePath("/basis/")).detectSupport(renderer);
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).setKTX2Loader(ktx2Loader);
      const trackUrl = raw.metadata.mesh.url;
      const sceneryUrl = raw.metadata.mesh.scenery?.[0];
      const trafficCarsUrl = raw.traffic?.cars;
      if (!trackUrl || !sceneryUrl) throw Error("Town13 is missing its city or road model.");
      const [loadedCar, loadedTrack, loadedCity, loadedTraffic] = await Promise.all([
        loader.loadAsync(withBasePath(car!.modelUrl!)),
        loader.loadAsync(withBasePath(trackUrl)),
        loader.loadAsync(withBasePath(sceneryUrl)),
        trafficCarsUrl ? loader.loadAsync(withBasePath(trafficCarsUrl)) : Promise.resolve(null),
      ]);
      const model = loadedCar.scene;
      if (disposed) {
        release(model);
        release(loadedTrack.scene);
        release(loadedCity.scene);
        if (loadedTraffic) release(loadedTraffic.scene);
        ktx2Loader.dispose();
        ktx2Loader = null;
        return;
      }
      scene.add(model);
      const trackRoot = loadedTrack.scene;
      scene.add(trackRoot);
      // CARLA's scenery GLB already stores its placements in the track's centered coordinate space.
      // metadata.modelOffset is the source-map origin used by the converter, not an extra scene transform.
      attachCityScenery(trackRoot, loadedCity.scene);
      const roads: number[][][] = [raw.samples.map((sample) => {
        const half = Math.max(4, sample.w * 0.5);
        const sideX = sample.t[2] ?? 0;
        const sideZ = -(sample.t[0] ?? 1);
        return [
          sample.p[0] + sideX * half, sample.p[1], sample.p[2] + sideZ * half,
          sample.p[0] - sideX * half, sample.p[1], sample.p[2] - sideZ * half,
        ];
      })];
      const tiles = new Map<string, THREE.Mesh[]>();
      const colliderNames = raw.metadata.mesh.colliders ?? ["Track_Collider_Road"];
      trackRoot.updateMatrixWorld(true);
      const collisionMeshes: THREE.Mesh[] = [];
      const collisionMaterial = new THREE.MeshBasicMaterial({ visible: false, side: THREE.DoubleSide });
      trackRoot.traverse((object) => {
        const mesh = object as THREE.Mesh;
        if (!mesh.isMesh) return;
        const roadSurface = mesh.name === "Track_Surface_Road";
        if (!roadSurface && !colliderNames.some((name) => mesh.name.includes(name))) return;
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const sourceBounds = mesh.geometry.boundingBox;
        if (!sourceBounds) return;
        const horizontalSpan = Math.max(sourceBounds.max.x - sourceBounds.min.x, sourceBounds.max.z - sourceBounds.min.z);
        // Town13's Track_Collider_Road node is a malformed 10 cm fragment. Use the mapped road surface for contact.
        if (!roadSurface && /Road/i.test(mesh.name) && horizontalSpan < 100) return;
        const collider = new THREE.Mesh(mesh.geometry, collisionMaterial);
        collider.name = `${mesh.name}_FreeRoamCollision`;
        collider.matrixAutoUpdate = false;
        collider.matrix.copy(mesh.matrixWorld);
        scene.add(collider);
        collisionMeshes.push(collider);
        if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox?.clone();
        if (!bounds) return;
        bounds.applyMatrix4(mesh.matrixWorld);
        for (let x = Math.floor(bounds.min.x / 32); x <= Math.floor(bounds.max.x / 32); x++) {
          for (let z = Math.floor(bounds.min.z / 32); z <= Math.floor(bounds.max.z / 32); z++) {
            const key = `${x},${z}`;
            const bin = tiles.get(key) ?? [];
            bin.push(collider);
            tiles.set(key, bin);
          }
        }
      });
      if (!collisionMeshes.some((mesh) => /Road/i.test(mesh.name))) {
        const points = roads[0];
        const geometry = new THREE.BufferGeometry();
        const positions = points.flat();
        const indices: number[] = [];
        for (let i = 1; i < points.length; i++) {
          const j = i * 2;
          indices.push(j - 2, j - 1, j, j, j - 1, j + 1);
        }
        geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
        geometry.setIndex(indices);
        geometry.computeVertexNormals();
        geometry.computeBoundingBox();
        const fallback = new THREE.Mesh(geometry, collisionMaterial);
        fallback.name = "Town13_RoadCollisionFallback";
        scene.add(fallback);
        collisionMeshes.push(fallback);
        for (let x = Math.floor(geometry.boundingBox!.min.x / 32); x <= Math.floor(geometry.boundingBox!.max.x / 32); x++) {
          for (let z = Math.floor(geometry.boundingBox!.min.z / 32); z <= Math.floor(geometry.boundingBox!.max.z / 32); z++) {
            const key = `${x},${z}`;
            const bin = tiles.get(key) ?? [];
            bin.push(fallback);
            tiles.set(key, bin);
          }
        }
      }
      snowBanks = addTownRoadSnow(scene, roads, quality);
      snowfall = createSnowfall(quality);
      if (snowfall) scene.add(snowfall.group);

      const firstRoad = roads.find((road) => road.length >= 4);
      if (!firstRoad || !raw.spawnGrid.length) throw Error("Town13 has no drivable start point.");
      const spawn = raw.spawnGrid[0];
      const origin = spawn.position;
      let yaw = spawn.yawRad;
      let speed = 0;
      let damage = 0;
      let hudAt = 0;
      let collisionAt = 0;
      const routes = buildTownRoadRoutes(roads, 70);
      if (!routes.length) throw Error("Town13 did not contain enough road geometry for street events.");
      let placement = 0;
      const streetEvents = buildTownStreetEvents(routes);
      const streetRules = new StreetEventRules(streetEvents, (event: StreetEvent) => {
        if (event.kind === "started") {
          setStreetMessage(`${event.run.sprint.name} started · follow the road to the finish`);
        } else if (event.kind === "split") {
          setStreetMessage(`Sprint split ${event.index + 1} · ${event.timeS.toFixed(2)} s`);
        } else if (event.kind === "finished") {
          setStreetMessage(`${event.run.sprint.name} finished · ${event.timeS.toFixed(2)} s`);
          try {
            const previous = Number(localStorage.getItem(BEST_STREET_SPRINT_KEY));
            if (!Number.isFinite(previous) || event.timeS < previous) localStorage.setItem(BEST_STREET_SPRINT_KEY, String(event.timeS));
          } catch {
            // Street timing remains usable for this session when storage is blocked.
          }
        } else if (event.kind === "trap") {
          setStreetMessage(`${event.trap.name} speed trap · ${Math.round(event.speedKmh)} km/h`);
        } else {
          setStreetMessage(`Sprint ended · ${event.why}`);
        }
      });
      const trafficSim = createTrafficSimFromJson(trafficJson);
      addOpenCityRoads(scene, trafficSim.net.lanes, raw.samples, tiles, collisionMaterial);
      const authoredTrafficModels = new Map<TrafficKind, { root: THREE.Object3D; width: number; height: number; length: number }[]>();
      loadedTraffic?.scene.traverse((object) => {
        const extras = object.userData as { trafficCar?: string; kind?: TrafficKind; level?: number; width?: number; height?: number; length?: number };
        if (!extras.trafficCar || extras.level !== 0 || !extras.kind || !extras.width || !extras.height || !extras.length) return;
        const entries = authoredTrafficModels.get(extras.kind) ?? [];
        entries.push({ root: object, width: extras.width, height: extras.height, length: extras.length });
        authoredTrafficModels.set(extras.kind, entries);
      });
      let trafficLevel = trafficRef.current;
      let trafficAccumulator = 0;
      const nearbyTraffic: TrafficCar[] = [];
      const trafficImpactAt = new WeakMap<TrafficCar, number>();
      const trafficPaints = PAINTS.map((color) => new THREE.MeshStandardMaterial({ color, roughness: 0.48, metalness: 0.12 }));
      const trafficGlass = new THREE.MeshStandardMaterial({ color: 0x18222a, roughness: 0.2, metalness: 0.15 });
      const trafficRubber = new THREE.MeshStandardMaterial({ color: 0x121416, roughness: 0.9 });
      const trafficLamp = new THREE.MeshStandardMaterial({ color: 0xffe7a5, emissive: 0xffba54, emissiveIntensity: 0.7 });
      const trafficTail = new THREE.MeshStandardMaterial({ color: 0xf14446, emissive: 0x7f1015, emissiveIntensity: 0.4 });
      const bodyGeometry = new THREE.BoxGeometry(1.85, 0.55, 4.3);
      const cabinGeometry = new THREE.BoxGeometry(1.5, 0.62, 2.1);
      const wheelGeometry = new THREE.CylinderGeometry(0.36, 0.36, 0.24, 12);
      const lampGeometry = new THREE.BoxGeometry(0.34, 0.15, 0.08);
      const trafficVisuals: TrafficVisual[] = [];
      for (let i = 0; i < 48; i++) {
        const group = new THREE.Group();
        group.visible = false;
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
        trafficVisuals.push({ group });
      }

      const reset = () => {
        placement++;
        model.position.set(origin[0], origin[1], origin[2]);
        yaw = spawn.yawRad;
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
          const trafficPlayer = trafficSim.player;
          trafficPlayer.on = true;
          trafficPlayer.x = x;
          trafficPlayer.z = z;
          trafficPlayer.dirX = Math.sin(yaw);
          trafficPlayer.dirZ = Math.cos(yaw);
          trafficPlayer.vx = trafficPlayer.dirX * speed;
          trafficPlayer.vz = trafficPlayer.dirZ * speed;
          trafficPlayer.turnRate = steer * speed / (3 + Math.abs(speed) * 0.65);
          trafficPlayer.halfLengthM = 2.3;
          trafficPlayer.halfWidthM = 1.05;
          trafficPlayer.flashes = false;
          trafficSim.eye.x = x;
          trafficSim.eye.z = z;
          if (trafficRef.current !== trafficLevel) {
            trafficLevel = trafficRef.current;
            if (trafficLevel === "off") trafficSim.clear();
            configureTownTraffic(trafficSim, trafficLevel, 12);
          }
          trafficAccumulator = Math.min(trafficAccumulator + dt, STEP_S * 4);
          while (trafficAccumulator >= STEP_S) {
            trafficSim.step(trafficSim.timeS + STEP_S);
            trafficAccumulator -= STEP_S;
          }
          const nearbyCount = trafficSim.near(x, z, 115, nearbyTraffic);
          nearbyTraffic.length = nearbyCount;
          nearbyTraffic.sort((a, b) => (a.x - x) ** 2 + (a.z - z) ** 2 - ((b.x - x) ** 2 + (b.z - z) ** 2));
          for (let i = 0; i < trafficVisuals.length; i++) {
            const visual = trafficVisuals[i];
            const other = i < nearbyCount ? nearbyTraffic[i] : null;
            visual.group.visible = other !== null;
            if (!other) continue;
            if (authoredTrafficModels.has(other.kind) && visual.kind !== other.kind) {
              const variants = authoredTrafficModels.get(other.kind)!;
              const authored = variants[i % variants.length];
              visual.group.clear();
              const body = authored.root.clone(true);
              body.position.set(0, 0, 0);
              body.rotation.set(0, 0, 0);
              body.scale.set(other.halfWidthM * 2 / authored.width, other.heightM / authored.height, other.lengthM / authored.length);
              visual.group.add(body);
              visual.kind = other.kind;
            }
            visual.group.position.set(other.x, other.y, other.z);
            visual.group.rotation.y = Math.atan2(other.dirX, other.dirZ);
            if (!visual.kind || !authoredTrafficModels.has(other.kind)) visual.group.scale.set(other.halfWidthM / 0.925, other.heightM / 1.48, other.lengthM / 4.3);
          }
          for (let i = 0; i < nearbyCount; i++) {
            const other = nearbyTraffic[i];
            const halfLength = other.lengthM * 0.5;
            const reach = Math.hypot(halfLength + 1.15, other.halfWidthM + 0.7);
            if (Math.hypot(x - other.x, z - other.z) > reach) continue;
            collided = true;
            if (sprintRef.current?.mode === "clean-run") sprintRef.current.clean = false;
            x = previousX;
            z = previousZ;
            if (now - (trafficImpactAt.get(other) ?? -Infinity) > 900) {
              const relativeSpeed = speed - other.v * (other.dirX * Math.sin(yaw) + other.dirZ * Math.cos(yaw));
              const hit = damageFromImpact(relativeSpeed, damageEnabledRef.current);
              damage = Math.min(100, damage + hit);
              trafficImpactAt.set(other, now);
              collisionAt = now;
              // Send struck AI cars into the shared traffic rigid-body state. They coast, yaw, take dents,
              // and can contact other moving traffic through StruckCars until they settle.
              const hitNormal = new THREE.Vector3(other.x - x, 0, other.z - z);
              if (hitNormal.lengthSq() < 1e-5) hitNormal.set(-Math.sin(yaw), 0, -Math.cos(yaw));
              hitNormal.normalize();
              const impulseSpeed = Math.max(1.2, Math.min(12, Math.abs(relativeSpeed) * 0.48));
              trafficSim.strike(other, -hitNormal.x * impulseSpeed, -hitNormal.z * impulseSpeed, steer * Math.min(1.8, impulseSpeed * 0.12));
              speed *= -0.12;
              report(hit ? `Traffic impact · ${hit}% damage` : "Traffic contact · slow down and give room");
            } else speed *= 0.25;
            break;
          }
          model.position.set(x, ground.point.y + 0.015, z);
        }
        model.rotation.y = yaw;
        streetRules.update({ timeS: now / 1000, x: model.position.x, z: model.position.z, speedMs: Math.abs(speed), carId: choice, placement, autopilot: false });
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
        updateCityScenery(camera);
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
      resetCityScenery();
      if (previousTrack?.id) setActiveTrack(previousTrack.id, previousTrack.raw);
      ktx2Loader?.dispose();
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
          <h1 className="m-0 text-lg font-black tracking-[0.12em]">FREE ROAM <span className="font-medium tracking-normal text-slate-400">· Town13</span></h1>
          <p className="m-0 text-xs text-slate-400">CARLA city streets, live lane-following traffic, street events, and impact damage</p>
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
        {streetMessage ? (
          <span className="max-w-[min(460px,70vw)] rounded-md border border-cyan-300/25 bg-black/75 px-3 py-2 text-xs font-semibold text-cyan-100 backdrop-blur">
            {streetMessage}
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
                <div><h3 className="m-0 text-sm font-bold">Street traffic</h3><p className="m-0 text-xs text-slate-400">Live cars follow Town13 city lanes</p></div>
                <strong className="text-xs uppercase text-cyan-300">{traffic}</strong>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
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
              Repair damage and reset to the Town13 start <span className="float-right font-mono text-slate-400">R</span>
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

/** Draw the city's authored traffic network as drivable streets and split its contact meshes into nearby tiles. */
function addOpenCityRoads(
  scene: THREE.Scene,
  lanes: readonly import("@/lib/traffic/net").Lane[],
  circuitSamples: RawTrackJson["samples"],
  tiles: Map<string, THREE.Mesh[]>,
  collisionMaterial: THREE.Material,
) {
  const tileSize = 32;
  const circuitCells = new Map<string, [number, number][]>();
  for (const sample of circuitSamples) {
    const gx = Math.floor(sample.p[0] / tileSize);
    const gz = Math.floor(sample.p[2] / tileSize);
    const key = `${gx},${gz}`;
    const points = circuitCells.get(key) ?? [];
    points.push([sample.p[0], sample.p[2]]);
    circuitCells.set(key, points);
  }
  const closeToCircuit = (x: number, z: number) => {
    const gx = Math.floor(x / tileSize);
    const gz = Math.floor(z / tileSize);
    for (let ox = -1; ox <= 1; ox++) for (let oz = -1; oz <= 1; oz++) {
      for (const [px, pz] of circuitCells.get(`${gx + ox},${gz + oz}`) ?? []) {
        if ((x - px) ** 2 + (z - pz) ** 2 < 12 ** 2) return true;
      }
    }
    return false;
  };

  const visualPositions: number[] = [];
  const visualIndices: number[] = [];
  const tilePositions = new Map<string, number[]>();
  for (const lane of lanes) {
    const pointCount = Math.floor(lane.points.length / 3);
    for (let i = 1; i < pointCount; i++) {
      const a = (i - 1) * 3;
      const b = i * 3;
      const ax = lane.points[a];
      const az = lane.points[a + 2];
      const bx = lane.points[b];
      const bz = lane.points[b + 2];
      const dx = bx - ax;
      const dz = bz - az;
      const length = Math.hypot(dx, dz);
      if (length < 0.2 || closeToCircuit((ax + bx) * 0.5, (az + bz) * 0.5)) continue;

      // Traffic's lane widths are center-to-kerb distances. Keep at least a narrow road shoulder
      // when a source lane omits width data.
      const left = Math.max(1.8, lane.roomLeftM || 0);
      const right = Math.max(1.8, lane.roomRightM || 0);
      const nx = dz / length;
      const nz = -dx / length;
      const y0 = lane.points[a + 1] + 0.035;
      const y1 = lane.points[b + 1] + 0.035;
      const quad = [
        ax + nx * left, y0, az + nz * left,
        ax - nx * right, y0, az - nz * right,
        bx + nx * left, y1, bz + nz * left,
        bx - nx * right, y1, bz - nz * right,
      ];
      const base = visualPositions.length / 3;
      visualPositions.push(...quad);
      visualIndices.push(base, base + 1, base + 2, base + 2, base + 1, base + 3);

      const minX = Math.min(quad[0], quad[3], quad[6], quad[9]);
      const maxX = Math.max(quad[0], quad[3], quad[6], quad[9]);
      const minZ = Math.min(quad[2], quad[5], quad[8], quad[11]);
      const maxZ = Math.max(quad[2], quad[5], quad[8], quad[11]);
      for (let tx = Math.floor(minX / tileSize); tx <= Math.floor(maxX / tileSize); tx++) {
        for (let tz = Math.floor(minZ / tileSize); tz <= Math.floor(maxZ / tileSize); tz++) {
          const key = `${tx},${tz}`;
          const positions = tilePositions.get(key) ?? [];
          positions.push(...quad);
          tilePositions.set(key, positions);
        }
      }
    }
  }

  if (visualPositions.length === 0) return;
  const visualGeometry = new THREE.BufferGeometry();
  visualGeometry.setAttribute("position", new THREE.Float32BufferAttribute(visualPositions, 3));
  visualGeometry.setIndex(visualIndices);
  visualGeometry.computeVertexNormals();
  const asphalt = new THREE.MeshStandardMaterial({ color: 0x414449, roughness: 0.96, metalness: 0.01 });
  const streets = new THREE.Mesh(visualGeometry, asphalt);
  streets.name = "Town13_OpenStreetNetwork";
  streets.receiveShadow = true;
  scene.add(streets);

  for (const [key, positions] of tilePositions) {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute("position", new THREE.Float32BufferAttribute(positions, 3));
    const indexCount = (positions.length / 3 / 4) * 6;
    const indices = new Uint32Array(indexCount);
    let cursor = 0;
    for (let vertex = 0; vertex < positions.length / 3; vertex += 4) {
      indices[cursor++] = vertex;
      indices[cursor++] = vertex + 1;
      indices[cursor++] = vertex + 2;
      indices[cursor++] = vertex + 2;
      indices[cursor++] = vertex + 1;
      indices[cursor++] = vertex + 3;
    }
    geometry.setIndex(new THREE.BufferAttribute(indices, 1));
    geometry.computeBoundingBox();
    const collider = new THREE.Mesh(geometry, collisionMaterial);
    collider.name = `Town13_OpenStreetCollision_${key}`;
    collider.matrixAutoUpdate = false;
    scene.add(collider);
    const bin = tiles.get(key) ?? [];
    bin.push(collider);
    tiles.set(key, bin);
  }
}
