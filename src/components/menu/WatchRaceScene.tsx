"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import {
  buildRB22Car,
  createRB22LiveryMaps,
  loadRB22Template,
  RB22_URL,
  STEERING_RATIO,
  type RB22Visual,
} from "@/f1/rb22.mjs";
import { withBasePath } from "@/lib/base-path";
import { LOW_TRACK_TEXTURE_BUDGET } from "@/lib/render/gltf-texture-budget";
import { createGltfLoader } from "@/lib/render/gltf-loader";
import { TRACKS } from "@/lib/track-registry";
import type { F1WatchReplayDriver, F1WatchSample } from "@/lib/f1-watch/replay-data";
import {
  createF1WatchTrackProjector,
  parseF1WatchCircuit,
  positionOnF1WatchCircuit,
  type F1WatchCircuitData,
  type F1WatchTrackPosition,
} from "@/lib/f1-watch/track-projection";

type Camera = "overview" | "follow" | "onboard";
type ReplayMotion = "recorded" | "sector-reconstruction";
type LiveryMaps = ReturnType<typeof createRB22LiveryMaps>;

const TEAM_SKINS: ReadonlyArray<readonly [RegExp, string]> = [
  [/red bull/, "red-bull"],
  [/mercedes/, "mercedes"],
  [/mclaren/, "mclaren"],
  [/aston martin/, "aston-martin"],
  [/ferrari/, "ferrari"],
  [/haas/, "haas"],
  [/williams/, "williams"],
  [/audi|sauber|stake/, "audi"],
  [/cadillac/, "cadillac"],
];
let templateLoad: Promise<THREE.Group> | null = null;

function loadTemplate(): Promise<THREE.Group> {
  if (!templateLoad) {
    templateLoad = loadRB22Template(withBasePath(RB22_URL)).catch((error: unknown) => {
      templateLoad = null;
      throw error;
    });
  }
  return templateLoad;
}

function teamColour(value: string): THREE.Color {
  return /^#[\da-f]{6}$/i.test(value) ? new THREE.Color(value) : new THREE.Color("#e10600");
}

function skinForTeam(team: string): string | null {
  const normalized = team.toLowerCase();
  return TEAM_SKINS.find(([pattern]) => pattern.test(normalized))?.[1] ?? null;
}

function loadSkinTexture(path: string, textures: Map<string, Promise<THREE.Texture>>): Promise<THREE.Texture> {
  const url = withBasePath(path);
  let pending = textures.get(url);
  if (!pending) {
    pending = new THREE.TextureLoader().loadAsync(url).then((texture) => {
      const source = texture.image as { width?: number; height?: number };
      const maxSide = Math.max(source.width ?? 0, source.height ?? 0);
      if (maxSide > 1024 && typeof document !== "undefined") {
        const canvas = document.createElement("canvas");
        const scale = 1024 / maxSide;
        canvas.width = Math.max(1, Math.round((source.width ?? 1) * scale));
        canvas.height = Math.max(1, Math.round((source.height ?? 1) * scale));
        const context = canvas.getContext("2d");
        if (context) {
          context.drawImage(texture.image, 0, 0, canvas.width, canvas.height);
          texture.dispose();
          const resized = new THREE.CanvasTexture(canvas);
          resized.flipY = false;
          resized.colorSpace = THREE.SRGBColorSpace;
          resized.wrapS = THREE.RepeatWrapping;
          resized.wrapT = THREE.RepeatWrapping;
          resized.anisotropy = 1;
          return resized;
        }
      }
      texture.flipY = false;
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = THREE.RepeatWrapping;
      texture.wrapT = THREE.RepeatWrapping;
      texture.anisotropy = 1;
      return texture;
    }).catch((error: unknown) => {
      textures.delete(url);
      throw error;
    });
    textures.set(url, pending);
  }
  return pending;
}

function fallbackLivery(driver: F1WatchReplayDriver, template: THREE.Group, teamIndex: number): LiveryMaps {
  const paint = teamColour(driver.colour);
  const accent = paint.clone().lerp(new THREE.Color("#ffffff"), 0.3);
  const secondary = paint.clone().multiplyScalar(0.35);
  return createRB22LiveryMaps(template, {
    paint: paint.getHex(),
    accent: accent.getHex(),
    secondary: secondary.getHex(),
    teamLabel: driver.team.slice(0, 18),
    index: teamIndex,
  });
}

function liveryForDriver(
  driver: F1WatchReplayDriver,
  template: THREE.Group,
  teamIndex: number,
  cache: Map<string, Promise<LiveryMaps | null>>,
  textures: Map<string, Promise<THREE.Texture>>
): Promise<LiveryMaps | null> {
  const skin = skinForTeam(driver.team);
  if (skin === "red-bull") return Promise.resolve(null);
  const key = `${skin ?? driver.team.toLowerCase()}|${driver.colour}`;
  let pending = cache.get(key);
  if (!pending) {
    if (skin) {
      const root = `/cars/hyper-rb22/skins/${skin}`;
      pending = Promise.all([loadSkinTexture(`${root}/paint.png`, textures), loadSkinTexture(`${root}/decals.png`, textures)])
        .then(([paint, decals]) => ({
          paint,
          decals,
          accent: teamColour(driver.colour).getHex(),
        }))
        .catch((error: unknown) => {
          console.warn(`RB22 ${driver.team} livery textures failed to load; using a generated team-colour livery.`, error);
          return fallbackLivery(driver, template, teamIndex);
        });
    } else {
      pending = Promise.resolve(fallbackLivery(driver, template, teamIndex));
    }
    cache.set(key, pending);
  }
  return pending;
}

async function loadReplayCircuit(trackId: string): Promise<F1WatchCircuitData> {
  const info = TRACKS.find((track) => track.id === trackId);
  if (!info?.dataUrl) throw new Error("The selected circuit has no track data in this build.");
  const response = await fetch(withBasePath(info.dataUrl));
  if (!response.ok) throw new Error(`Could not load ${info.name} track data (${response.status}).`);
  return parseF1WatchCircuit(await response.json());
}

function circuitBounds(circuit: F1WatchCircuitData) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const point of circuit.points) {
    minX = Math.min(minX, point.x);
    maxX = Math.max(maxX, point.x);
    minY = Math.min(minY, point.y);
    maxY = Math.max(maxY, point.y);
    minZ = Math.min(minZ, point.z);
    maxZ = Math.max(maxZ, point.z);
  }
  return { minX, maxX, minY, maxY, minZ, maxZ };
}

function sampleAt(samples: readonly F1WatchSample[], timeMs: number) {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (samples[middle].timeMs < timeMs) low = middle + 1;
    else high = middle;
  }
  const index = Math.max(0, low - 1);
  const current = samples[index];
  const next = samples[Math.min(samples.length - 1, index + 1)];
  const span = next.timeMs - current.timeMs;
  const blend = span > 0 ? Math.max(0, Math.min(1, (timeMs - current.timeMs) / span)) : 0;
  const interpolate = (a: number | undefined, b: number | undefined) =>
    a === undefined ? b : b === undefined ? a : a + (b - a) * blend;
  return {
    sample: current,
    next,
    blend,
    speedKph: interpolate(current.speedKph, next.speedKph),
    lapProgress: interpolate(current.lapProgress, next.lapProgress),
    gridOffsetM: interpolate(current.gridOffsetM, next.gridOffsetM),
    travelDistanceM: interpolate(current.travelDistanceM, next.travelDistanceM),
    drs: blend < 0.5 ? current.drs : next.drs,
  };
}

function hideCircuitColliders(root: THREE.Object3D, colliderNames: ReadonlySet<string>) {
  root.traverse((object) => {
    let node: THREE.Object3D | null = object;
    let hidden = false;
    while (node) {
      if (node.userData?.hidden || node.userData?.collider || colliderNames.has(node.name) || /collider/i.test(node.name)) {
        hidden = true;
        break;
      }
      if (node === root) break;
      node = node.parent;
    }
    if (hidden) object.visible = false;
    if (object instanceof THREE.Mesh) {
      object.castShadow = false;
      object.receiveShadow = false;
    }
  });
}

function disposeCircuit(root: THREE.Object3D) {
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>();
  const textures = new Set<THREE.Texture>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    geometries.add(object.geometry);
    for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
      materials.add(material);
      for (const value of Object.values(material)) {
        if (value instanceof THREE.Texture) textures.add(value);
      }
    }
  });
  for (const texture of textures) texture.dispose();
  for (const material of materials) material.dispose();
  for (const geometry of geometries) geometry.dispose();
}

export function WatchRaceScene({
  drivers,
  trackId,
  focusedDriver,
  timeMs,
  camera,
  motion,
  loadingLabel,
  rendererErrorLabel,
  playing,
}: {
  drivers: readonly F1WatchReplayDriver[];
  trackId: string;
  focusedDriver: F1WatchReplayDriver;
  timeMs: number;
  camera: Camera;
  motion: ReplayMotion;
  loadingLabel: string;
  rendererErrorLabel: string;
  playing: boolean;
}) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderState = useRef({ drivers, trackId, focusedNumber: focusedDriver.number, timeMs, camera, motion, playing });
  const dirty = useRef(true);
  const scheduleRender = useRef<(() => void) | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    renderState.current = { drivers, trackId, focusedNumber: focusedDriver.number, timeMs, camera, motion, playing };
    dirty.current = true;
    scheduleRender.current?.();
  }, [drivers, trackId, focusedDriver.number, timeMs, camera, motion, playing]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || drivers.length === 0) return;
    setLoading(true);
    setError(null);
    let disposed = false;
    let animationFrame = 0;
    let lastRender = 0;
    let renderer: THREE.WebGLRenderer | null = null;
    let resizeObserver: ResizeObserver | null = null;
    let resizeHandler: (() => void) | null = null;
    let circuitRoot: THREE.Object3D | null = null;
    const skinTextures = new Map<string, Promise<THREE.Texture>>();
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#090d12");
    scene.add(new THREE.HemisphereLight(0xc8d7e5, 0x161b22, 2.2));
    const keyLight = new THREE.DirectionalLight(0xffffff, 3.2);
    keyLight.position.set(-80, 120, -40);
    scene.add(keyLight);

    try {
      renderer = new THREE.WebGLRenderer({
        canvas,
        antialias: false,
        alpha: false,
        powerPreference: "low-power",
      });
      renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = 1.1;
      renderer.shadowMap.enabled = false;

      const camera3d = new THREE.PerspectiveCamera(48, 1, 0.1, 100000);
      let projector: ReturnType<typeof createF1WatchTrackProjector> | null = null;
      let replayCircuit: F1WatchCircuitData | null = null;
      let bounds: ReturnType<typeof circuitBounds> | null = null;
      let span = 40;
      let ready = false;

      const resize = () => {
        if (!renderer) return;
        const width = Math.max(1, canvas.clientWidth);
        const height = Math.max(1, canvas.clientHeight);
        renderer.setSize(width, height, false);
        camera3d.aspect = width / height;
        camera3d.updateProjectionMatrix();
        dirty.current = true;
        scheduleRender.current?.();
      };
      if (typeof ResizeObserver !== "undefined") {
        resizeObserver = new ResizeObserver(resize);
        resizeObserver.observe(canvas);
      } else {
        resizeHandler = resize;
        window.addEventListener("resize", resizeHandler);
      }
      resize();

      const cars: Array<{
        driver: F1WatchReplayDriver;
        visual: RB22Visual;
        wheelRestY: number[];
        lastSuspensionUpdate: { steering: number; frontTravel: number; rearTravel: number; updatedAt: number };
      }> = [];
      const draw = () => {
        if (!projector || !bounds || !ready) return;
        const state = renderState.current;
        const now = performance.now();
        const focused = state.drivers.find((driver) => driver.number === state.focusedNumber) ?? state.drivers[0];
        let cameraTarget: F1WatchTrackPosition | null = null;
        let targetPosition: THREE.Vector3 | null = null;

        for (const car of cars) {
          const { driver, visual } = car;
          const first = driver.samples[0]?.timeMs ?? 0;
          const last = driver.samples[driver.samples.length - 1]?.timeMs ?? 0;
          const active = state.timeMs >= first;
          visual.group.visible = active;
          if (!active) continue;
          const telemetry = sampleAt(driver.samples, Math.min(state.timeMs, last));
          const position = projector.place(telemetry.sample, telemetry.next, telemetry.blend);
          visual.group.position.set(position.x, position.y, position.z);
          visual.group.rotation.y = Math.PI / 2 - position.heading;
          if (telemetry.lapProgress !== undefined && replayCircuit) {
            const spin =
              -(((telemetry.lapProgress * replayCircuit.lengthM + (telemetry.gridOffsetM ?? 0)) / 0.34) %
                (Math.PI * 2));
            for (const wheel of visual.wheels) wheel.spin.rotation.z = spin;
          } else if (telemetry.travelDistanceM !== undefined) {
            const spin = -((telemetry.travelDistanceM / 0.34) % (Math.PI * 2));
            for (const wheel of visual.wheels) wheel.spin.rotation.z = spin;
          } else if (telemetry.sample.distanceM !== undefined) {
            const spin = -((telemetry.sample.distanceM / 0.34) % (Math.PI * 2));
            for (const wheel of visual.wheels) wheel.spin.rotation.z = spin;
          } else if (telemetry.speedKph !== undefined) {
            const spin = -((((state.timeMs / 1000) * (telemetry.speedKph / 3.6)) / 0.34) % (Math.PI * 2));
            for (const wheel of visual.wheels) wheel.spin.rotation.z = spin;
          }
          if (replayCircuit) {
            const steering = THREE.MathUtils.clamp(Math.atan(3.6 * position.curvature), -0.45, 0.45);
            visual.wheels[0].pivot.rotation.y = steering;
            visual.wheels[1].pivot.rotation.y = steering;
            visual.steeringWheel.rotation.x = -steering * STEERING_RATIO;

            const frontTrack = positionOnF1WatchCircuit(position.s + 1.8, replayCircuit);
            const rearTrack = positionOnF1WatchCircuit(position.s - 1.8, replayCircuit);
            const frontTravel = THREE.MathUtils.clamp(frontTrack.y - position.y, -0.08, 0.08);
            const rearTravel = THREE.MathUtils.clamp(rearTrack.y - position.y, -0.08, 0.08);
            for (let index = 0; index < visual.wheels.length; index++) {
              visual.wheels[index].pivot.position.y =
                car.wheelRestY[index] + (index < 2 ? frontTravel : rearTravel);
            }
            const suspensionChanged =
              Math.abs(steering - car.lastSuspensionUpdate.steering) > 0.012 ||
              Math.abs(frontTravel - car.lastSuspensionUpdate.frontTravel) > 0.006 ||
              Math.abs(rearTravel - car.lastSuspensionUpdate.rearTravel) > 0.006;
            if (suspensionChanged && now - car.lastSuspensionUpdate.updatedAt >= 75) {
              visual.updateSuspension();
              car.lastSuspensionUpdate = { steering, frontTravel, rearTravel, updatedAt: now };
            }

            const progress =
              (((position.s % replayCircuit.lengthM) + replayCircuit.lengthM) % replayCircuit.lengthM) /
              replayCircuit.lengthM;
            const estimatedDrs =
              state.motion === "sector-reconstruction" &&
              (telemetry.speedKph ?? 0) >= 180 &&
              replayCircuit.drsZones.some((zone) => progress >= zone.start && progress <= zone.end);
            const drsOpen = telemetry.drs === undefined ? estimatedDrs : telemetry.drs >= 10;
            const rearFlap = visual.drsFlap;
            const rearTarget =
              Number(rearFlap.userData.closedRotation ?? 0) +
              Number(rearFlap.userData.openingDirection ?? 1) *
                Number(rearFlap.userData.openAngle ?? 0) *
                Number(drsOpen);
            rearFlap.rotation.x = THREE.MathUtils.lerp(rearFlap.rotation.x, rearTarget, 0.24);
            for (const flap of [visual.frontWingFlap, visual.frontWingFlap2]) {
              if (!flap) continue;
              const frontTarget =
                Number(flap.userData.closedRotation ?? flap.rotation.x) + 0.2 * Number(drsOpen);
              flap.rotation.x = THREE.MathUtils.lerp(flap.rotation.x, frontTarget, 0.24);
            }
          }
          if (driver.number === focused.number) {
            cameraTarget = position;
            targetPosition = visual.group.position;
          }
        }

        if (!cameraTarget || !targetPosition) {
          const firstActive = cars.find(({ driver }) => state.timeMs >= driver.samples[0].timeMs);
          if (firstActive) {
            const telemetry = sampleAt(firstActive.driver.samples, Math.min(state.timeMs, firstActive.driver.samples[firstActive.driver.samples.length - 1].timeMs));
            cameraTarget = projector.place(telemetry.sample, telemetry.next, telemetry.blend);
            targetPosition = firstActive.visual.group.position;
          }
        }

        if (state.camera === "overview" || !cameraTarget || !targetPosition) {
          const centerX = (bounds.minX + bounds.maxX) / 2;
          const centerY = (bounds.minY + bounds.maxY) / 2;
          const centerZ = (bounds.minZ + bounds.maxZ) / 2;
          const distance = span * 1.25 / Math.tan(THREE.MathUtils.degToRad(camera3d.fov / 2));
          camera3d.position.set(centerX + distance * 0.3, centerY + distance * 0.78, centerZ + distance * 0.42);
          camera3d.lookAt(centerX, centerY, centerZ);
        } else {
          const forward = new THREE.Vector3(Math.cos(cameraTarget.heading), 0, Math.sin(cameraTarget.heading));
          if (state.camera === "onboard") {
            camera3d.position.copy(targetPosition).addScaledVector(forward, 0.25).add(new THREE.Vector3(0, 1.35, 0));
            camera3d.lookAt(targetPosition.clone().addScaledVector(forward, 38).add(new THREE.Vector3(0, 0.8, 0)));
          } else {
            camera3d.position
              .copy(targetPosition)
              .addScaledVector(forward, -18)
              .add(new THREE.Vector3(0, 8, 0));
            camera3d.lookAt(targetPosition.clone().addScaledVector(forward, 20).add(new THREE.Vector3(0, 0.4, 0)));
          }
        }
        renderer?.render(scene, camera3d);
      };
      const animate = (now: number) => {
        animationFrame = 0;
        if (disposed || (!dirty.current && !renderState.current.playing)) return;
        if (now - lastRender < 1000 / 30) {
          scheduleRender.current?.();
          return;
        }
        lastRender = now;
        dirty.current = false;
        draw();
        if (renderState.current.playing) scheduleRender.current?.();
      };
      scheduleRender.current = () => {
        if (!disposed && animationFrame === 0) animationFrame = requestAnimationFrame(animate);
      };
      scheduleRender.current();

      void (async () => {
        try {
          const [circuit, template] = await Promise.all([loadReplayCircuit(trackId), loadTemplate()]);
          if (disposed) return;
          replayCircuit = circuit;
          projector = createF1WatchTrackProjector(drivers, circuit);
          bounds = circuitBounds(circuit);
          span = Math.max(bounds.maxX - bounds.minX, bounds.maxZ - bounds.minZ, 40);
          keyLight.position.set(bounds.minX - span * 0.15, bounds.maxY + span * 0.6, bounds.minZ - span * 0.1);
          const gltf = await createGltfLoader({ embeddedTextureBudget: LOW_TRACK_TEXTURE_BUDGET })
            .loadAsync(withBasePath(circuit.meshUrl));
          if (disposed) {
            disposeCircuit(gltf.scene);
            return;
          }
          const root = gltf.scene;
          root.name = "WatchReplayCircuit";
          root.updateMatrixWorld(true);
          hideCircuitColliders(root, new Set(circuit.colliderNames));
          scene.add(root);
          circuitRoot = root;
          ready = true;
          const teamMaps = new Map<string, Promise<LiveryMaps | null>>();
          const teamIndexes = new Map<string, number>();
          for (let index = 0; index < drivers.length; index++) {
            if (disposed) return;
            const driver = drivers[index];
            const teamKey = driver.team.toLowerCase();
            if (!teamIndexes.has(teamKey)) teamIndexes.set(teamKey, teamIndexes.size);
            const maps = await liveryForDriver(driver, template, teamIndexes.get(teamKey) ?? 0, teamMaps, skinTextures);
            const visual = buildRB22Car(
              template,
              { wheelbase: 3.6, frontWeight: 0.46 },
              { originalLivery: true, index: teamIndexes.get(teamKey) ?? index },
            );
            if (maps) visual.setCustomLivery(maps);
            visual.setDriverVisible(false);
            visual.group.traverse((object) => {
              object.castShadow = false;
              object.receiveShadow = false;
            });
            scene.add(visual.group);
            cars.push({
              driver,
              visual,
              wheelRestY: visual.wheels.map((wheel) => wheel.pivot.position.y),
              lastSuspensionUpdate: {
                steering: 0,
                frontTravel: 0,
                rearTravel: 0,
                updatedAt: Number.NEGATIVE_INFINITY,
              },
            });
            dirty.current = true;
            scheduleRender.current?.();
            if (index % 2 === 1) await new Promise<void>((resolve) => setTimeout(resolve, 0));
          }
          if (!disposed) {
            setLoading(false);
            dirty.current = true;
          }
        } catch (reason) {
          if (!disposed) {
            setError(reason instanceof Error ? reason.message : String(reason));
            setLoading(false);
          }
        }
      })();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setLoading(false);
    }

    return () => {
      disposed = true;
      cancelAnimationFrame(animationFrame);
      resizeObserver?.disconnect();
      if (resizeHandler) window.removeEventListener("resize", resizeHandler);
      scheduleRender.current = null;
      if (circuitRoot) disposeCircuit(circuitRoot);
      for (const texture of skinTextures.values()) void texture.then((loaded) => loaded.dispose(), () => undefined);
      renderer?.dispose();
    };
  }, [drivers, trackId]);

  return (
    <div className="relative overflow-hidden rounded-lc-card bg-[#090d12]">
      <canvas ref={canvasRef} className="block aspect-video w-full" aria-label="3D RB22 telemetry replay" />
      {loading && !error ? (
        <div className="absolute inset-0 grid place-items-center bg-black/35 px-4 text-center text-sm text-lc-fog">
          {loadingLabel}
        </div>
      ) : null}
      {error ? (
        <div role="alert" className="absolute inset-x-3 bottom-3 rounded-lc-card border border-red-400/25 bg-red-950/85 p-3 text-sm text-red-200">
          {rendererErrorLabel} {error}
        </div>
      ) : null}
    </div>
  );
}
