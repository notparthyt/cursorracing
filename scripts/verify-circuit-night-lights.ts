import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import type { BuiltTrackData } from "@/lib/track-data";
import { createTrackSampleBuffer } from "@/lib/track-data";
import { applyCircuitNightLights, circuitNightSpec } from "@/lib/render/circuit-night-lights";
import { createVenueNightLighting } from "@/lib/render/venue-night-lighting";
import { loadGlbGeometry } from "./lib/glb-geometry";

const spec = circuitNightSpec("yas_marina_2021");
assert.ok(spec?.emissiveSurfaces?.length, "Yas Marina has emissive architecture surfaces");
assert.equal(spec.nightLook?.nightStars, 0.28, "Yas Marina keeps a light-pollution-dimmed star field");
assert.equal(spec.nightLook?.fillColor, 0x929292, "Yas Marina uses neutral fill to preserve scenery colours");
assert.equal(spec.nightLook?.shadowIntensity, 0.32, "Yas Marina floodlights preserve visible trackside shadows");
assert.equal(spec.nightLook?.fillIntensity, 0.46, "Yas Marina floodlighting keeps nearby buildings visible");
assert.equal(spec.nightLook?.environmentIntensity, 0.48, "Yas Marina ambient reflections reveal shadowed structures");
assert.equal(spec.nightLook?.exposure, 1.14, "Yas Marina floodlight highlights retain detail");
assert.ok(
  !spec.emissiveSurfaces.some((surface) => surface.materials.some((name) => name.includes("stand") || name.includes("grandstand"))),
  "Grandstands are lit by fixtures rather than self-emissive surfaces"
);
const unrelated = new THREE.MeshStandardMaterial();
unrelated.name = "unlit_material";
const root = new THREE.Group();
const surfaceMaterials = spec.emissiveSurfaces.map((surface, index) => {
  const material = new THREE.MeshStandardMaterial();
  material.name = surface.materials[0];
  material.map = new THREE.Texture();
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(4, 6, 8), [material, unrelated]);
  mesh.position.set(index * 20, 3, 4);
  root.add(mesh);
  return material;
});
const floodlight = new THREE.MeshStandardMaterial();
floodlight.name = "focos_altos_gradas_luces";
for (const x of [0, 30, 60]) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), floodlight);
  mesh.position.set(x, 20, 0);
  root.add(mesh);
}

const sample = createTrackSampleBuffer();
const track: Pick<BuiltTrackData, "projectWorldToTrack" | "samples" | "totalLengthM"> = {
  samples: [],
  totalLengthM: 100,
  projectWorldToTrack(worldX, worldZ) {
    sample.position.set(worldX, 0, worldZ + 30);
    return { sample, s: worldX, lateralOffset: 0, distSq: 900 };
  },
};
const result = applyCircuitNightLights(root, track, {
  mode: "floodlit",
  lamps: spec.lamps,
  emissiveSurfaces: spec.emissiveSurfaces,
});

spec.emissiveSurfaces.forEach((surface, index) => {
  const material = surfaceMaterials[index];
  assert.equal(material.userData.nightEmissive.night, surface.glow);
  assert.equal(material.emissive.getHex(), surface.color);
  assert.equal(material.emissiveMap, material.map);
});
assert.equal(unrelated.userData.nightEmissive, undefined);
assert.equal(result.lamps.length, 3);
assert.ok(result.lamps.every((lamp) => lamp.beam?.intensity === 260));
assert.ok(!("glows" in result), "No architectural particle points are generated");

const venue = createVenueNightLighting(root, track, {}, { modelLamps: result.lamps.slice(0, 2) });
const spotlights = venue.group.children.filter((child): child is THREE.SpotLight => child instanceof THREE.SpotLight);
assert.equal(spotlights.length, 2, "Track floodlights add directional spotlights");
assert.equal(spotlights[0].target.position.z, 30, "Mast beam targets the projected road point");
assert.equal(spotlights[0].castShadow, false, "Local floodlights keep shadow-map cost bounded");
venue.setNight(1);
assert.equal(spotlights[0].intensity, 260, "Fixture spotlight intensity follows the night share");
venue.dispose();

const mastFixtures = Array.from({ length: 13 }, (_, i) => ({
  x: i * 10,
  y: 20,
  z: 0,
  heightM: 18,
  towardX: 1,
  towardZ: 0,
  roadDistM: 9,
  s: i,
  color: 0xffffff,
  pool: 1,
  glowSizeM: 2,
  beam: { intensity: 220, distanceM: 125, angleRad: 0.68, penumbra: 0.45 },
}));
const boundedVenue = createVenueNightLighting(new THREE.Group(), track, {}, { modelLamps: mastFixtures });
assert.equal(
  boundedVenue.group.children.filter((child) => child instanceof THREE.SpotLight).length,
  12,
  "Circuit floodlights stay within the fixed spotlight budget"
);
boundedVenue.dispose();

for (const id of [
  "abu_dhabi_2024",
  "bahrain_2027",
  "jeddah_f1_2024",
  "jeddah_nukedrop_2024",
  "las_vegas",
  "las_vegas_f1_2024",
  "singapore_f1_2023",
]) {
  const spec = circuitNightSpec(id);
  assert.ok(spec, `${id} has a circuit-specific night-lighting spec`);
  assert.equal(spec.mode, "floodlit", `${id} is lit as a night-race circuit`);
  const raw = JSON.parse(
    readFileSync(path.join("public", "tracks", id, "track_data.json"), "utf8")
  ) as {
    samples: { p: [number, number, number]; s: number }[];
  };
  const root = loadGlbGeometry(path.join("public", "tracks", id, `${id}.glb`));
  const lampMaterials = new Set(spec.lamps.flatMap((group) => group.materials));
  const materials = new Map<string, THREE.MeshStandardMaterial>();
  root.traverse((object) => {
    if (!(object instanceof THREE.Mesh)) return;
    const name = object.userData.materialName;
    if (typeof name !== "string" || !lampMaterials.has(name)) return;
    let material = materials.get(name);
    if (!material) {
      material = new THREE.MeshStandardMaterial();
      material.name = name;
      materials.set(name, material);
    }
    object.material = material;
  });
  const trackSample = createTrackSampleBuffer();
  const track: Pick<BuiltTrackData, "projectWorldToTrack"> = {
    projectWorldToTrack(worldX, worldZ) {
      let nearest = raw.samples[0];
      let distSq = Infinity;
      for (const point of raw.samples) {
        const dx = point.p[0] - worldX;
        const dz = point.p[2] - worldZ;
        const candidateDistSq = dx * dx + dz * dz;
        if (candidateDistSq < distSq) {
          nearest = point;
          distSq = candidateDistSq;
        }
      }
      trackSample.position.set(...nearest.p);
      return { sample: trackSample, s: nearest.s, lateralOffset: 0, distSq };
    },
  };
  const result = applyCircuitNightLights(root, track, spec);
  assert.ok(materials.size > 0, `${id} has configured lamp materials in its actual GLB`);
  assert.ok(
    [...materials.values()].some((material) => material.userData.nightEmissive),
    `${id} marks its actual lamp materials to glow at night`
  );
  assert.ok(result.lamps.length > 0, `${id} resolves real fixture positions for the night-light pool`);
  console.log(`PASS ${id} resolves ${result.lamps.length} real fixture lights from its GLB`);
}

console.log("PASS Yas Marina keeps dimmed stars and fixture-directed light without per-frame shadow costs");
