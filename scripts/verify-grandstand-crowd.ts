import { readFileSync } from "node:fs";
import path from "node:path";
import * as THREE from "three";
import { createGrandstandCrowd } from "../src/lib/render/grandstand-crowd";
import { createCrowds } from "../src/lib/render/crowds";
import { createGroundHit, type GroundHit } from "../src/lib/sim/f12026-car/TrackColliderQuery";
import { getActiveTrackData, setActiveTrack, type RawTrackJson } from "../src/lib/track-data";
import { loadGlbGeometry } from "./lib/glb-geometry";
import { decayRainDropIntensity } from "../src/lib/render/rain-lens-effect";

let failed = 0;
function check(name: string, pass: boolean): void {
  console.log(`${pass ? "PASS" : "FAIL"}  ${name}`);
  if (!pass) failed++;
}

const root = new THREE.Group();
const seats = new THREE.Mesh(
  new THREE.BoxGeometry(12, 0.1, 4),
  new THREE.MeshStandardMaterial({ color: 0x888888 })
);
seats.name = "Grandstand_Seats";
seats.position.y = 3;
root.add(seats);
const spline = new THREE.CatmullRomCurve3([
  new THREE.Vector3(-10, 0, -10),
  new THREE.Vector3(10, 0, -10),
  new THREE.Vector3(10, 0, 10),
  new THREE.Vector3(-10, 0, 10),
]);

const crowd = createGrandstandCrowd(root, "verify", spline);
check("upward-facing grandstand geometry produces spectators", (crowd?.seatCount ?? 0) > 0);
if (crowd) {
  crowd.update(1000, "high");
  check("high quality enables crowd instances", crowd.group.visible && (crowd.group.children[0] as THREE.InstancedMesh).count > 0);
  crowd.update(1200, "low");
  check("low quality disables crowd instances", !crowd.group.visible && (crowd.group.children[0] as THREE.InstancedMesh).count === 0);
  crowd.dispose();
}

for (const id of ["las_vegas", "mexico_city", "lusail", "melbourne", "shanghai_blckbox_2021", "cota"]) {
  const raw = JSON.parse(readFileSync(path.join("public", "tracks", id, "track_data.json"), "utf8")) as RawTrackJson;
  const root = loadGlbGeometry(path.join("public", "tracks", id, `${id}.glb`));
  root.traverse((object) => {
    if (object instanceof THREE.Mesh && typeof object.userData.materialName === "string") {
      object.material.name = object.userData.materialName;
    }
  });
  const spline = new THREE.CatmullRomCurve3(raw.samples.map(({ p }) => new THREE.Vector3(...p)), true);
  const modelCrowd = createGrandstandCrowd(root, id, spline);
  check(`${id} model has crowd-ready grandstand surfaces`, (modelCrowd?.seatCount ?? 0) > 0);
  modelCrowd?.dispose();

  if (id === "melbourne" || id === "shanghai_blckbox_2021") {
    setActiveTrack(id, raw);
    const generated = createCrowds(root, getActiveTrackData(), null, 1);
    check(
      `${id} non-audience materials do not suppress generated seated spectators`,
      Boolean(generated && !generated.survey.ownCrowd && generated.survey.seats > 0)
    );
    if (id === "melbourne") {
      generated?.setTier("low");
      check("Low graphics keeps a lightweight crowd visible", Boolean(generated?.mesh.visible));
    }
    generated?.dispose();
  }
}

for (const id of ["baku_f1_2022", "sepang_chq_2026"]) {
  const raw = JSON.parse(readFileSync(path.join("public", "tracks", id, "track_data.json"), "utf8")) as RawTrackJson;
  const root = loadGlbGeometry(path.join("public", "tracks", id, `${id}.glb`));
  root.traverse((object) => {
    if (object instanceof THREE.Mesh && typeof object.userData.materialName === "string") {
      object.material.name = object.userData.materialName;
    }
  });
  setActiveTrack(id, raw);
  const ground = {
    query(_x: number, _z: number, _probeY: number, out: GroundHit): boolean {
      Object.assign(out, createGroundHit(), { surface: "grass", source: "verify" });
      return true;
    },
  };
  const generated = createCrowds(root, getActiveTrackData(), ground, 1);
  check(`${id} venue without grandstands gets safe trackside spectators`, (generated?.survey.tracksideSpectators ?? 0) > 0);
  generated?.dispose();
}

check("active rain restores drops immediately", decayRainDropIntensity(0.1, 0.8, 1) === 0.8);
check("raindrops fade after rain stops", decayRainDropIntensity(0.8, 0, 4.5) < 0.3);
check("dry lenses do not retain raindrops", decayRainDropIntensity(0, 0, 1) === 0);

if (failed > 0) process.exit(1);
