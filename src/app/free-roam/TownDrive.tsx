"use client";

import { useEffect, useRef, useState } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/addons/libs/meshopt_decoder.module.js";
import { CARS } from "@/lib/cars/car-registry";
import { withBasePath } from "@/lib/base-path";
import { loadPlayerSettings } from "@/lib/settings/player-settings";
import { addTownRoadSnow, createSnowfall } from "@/lib/render/winter-snow";

const driveable = CARS.filter(car => car.modelUrl);
const keys = new Set(["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","KeyW","KeyA","KeyS","KeyD","KeyR"]);

export default function TownDrive() {
  const mount = useRef<HTMLDivElement>(null);
  const [choice, select] = useState("bugatti-bolide");
  const [status, report] = useState("Loading town…");
  const speedDisplay = useRef<HTMLOutputElement>(null);
  useEffect(() => {
    const host = mount.current!;
    const car = driveable.find(c => c.id === choice);
    if (!car?.modelUrl) return;
    let disposed = false;
    let snowBanks: THREE.Group | null = null;
    let snowfall: ReturnType<typeof createSnowfall> = null;
    const scene = new THREE.Scene();
    const quality = loadPlayerSettings().graphics.quality;
    const sky = 0xbed8e5;
    scene.background = new THREE.Color(sky);
    scene.fog = new THREE.Fog(sky,220,900);
    const camera = new THREE.PerspectiveCamera(58,1,0.1,1400);
    const renderer = new THREE.WebGLRenderer({antialias:true});
    renderer.setPixelRatio(Math.min(devicePixelRatio,1.5));
    host.append(renderer.domElement);
    scene.add(new THREE.HemisphereLight(0xfffaf2,0x87988b,2));
    const sun = new THREE.DirectionalLight(0xfff2d7,2.2);
    sun.position.set(3,6,-2);
    scene.add(sun);
    const resize = new ResizeObserver(() => {
      renderer.setSize(host.clientWidth,host.clientHeight);
      camera.aspect = host.clientWidth / Math.max(1,host.clientHeight);
      camera.updateProjectionMatrix();
    });
    resize.observe(host);
    const held = new Set<string>();
    const input = (e:KeyboardEvent) => {
      if (!keys.has(e.code) || e.target instanceof HTMLSelectElement) return;
      e.preventDefault();
      if (e.type === "keydown") held.add(e.code);
      else held.delete(e.code);
    };
    const clear = () => held.clear();
    window.addEventListener("keydown",input);
    window.addEventListener("keyup",input);
    window.addEventListener("blur",clear);
    const abort = new AbortController();
    report("Loading town…");
    async function start() {
      const res = await fetch(withBasePath("/free-roam/town-big.json"),{signal:abort.signal});
      if (!res.ok) throw Error("Town roads could not be loaded.");
      const roads:number[][][] = await res.json();
      const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
      const {scene:model} = await loader.loadAsync(withBasePath(car!.modelUrl!));
      if (disposed) { release(model); return; }
      scene.add(model);
      const surface = new THREE.MeshStandardMaterial({color:0x43474b,roughness:1,side:THREE.DoubleSide});
      const stripe = new THREE.LineBasicMaterial({color:0xe8e3bb});
      const lines:number[] = [];
      const tiles = new Map<string,THREE.Mesh[]>();
      for (const road of roads) {
        const vertices = road.flat();
        const indices:number[] = [];
        for (let i=1; i<road.length; i++) {
          const j = i*2;
          indices.push(j-2,j-1,j,j,j-1,j+1);
          if (i%2 === 1) for (const p of [road[i-1],road[i]]) {
            lines.push((p[0]+p[3])/2,p[1]+0.025,(p[2]+p[5])/2);
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute("position",new THREE.Float32BufferAttribute(vertices,3));
        g.setIndex(indices);
        g.computeVertexNormals();
        g.computeBoundingBox();
        const mesh = new THREE.Mesh(g,surface);
        scene.add(mesh);
        const b = g.boundingBox!;
        for(let x=Math.floor(b.min.x/32); x<=Math.floor(b.max.x/32); x++)
          for(let z=Math.floor(b.min.z/32); z<=Math.floor(b.max.z/32); z++){
            const key=x+","+z; const bin=tiles.get(key) ?? []; bin.push(mesh); tiles.set(key,bin);
          }
      }
      snowBanks = addTownRoadSnow(scene, roads, quality);
      snowfall = createSnowfall(quality);
      if (snowfall) scene.add(snowfall.group);
      const marks = new THREE.BufferGeometry();
      marks.setAttribute("position",new THREE.Float32BufferAttribute(lines,3));
      scene.add(new THREE.LineSegments(marks,stripe));
      const terrain = new THREE.Mesh(new THREE.PlaneGeometry(5000,5000),new THREE.MeshStandardMaterial({color:0x627b54}));
      terrain.rotation.x = -Math.PI/2;
      terrain.position.y = Math.min(...roads.map(r=>Math.min(...r.map(p=>p[1]))))-1;
      scene.add(terrain);
      const origin = roads[0][2], next = roads[0][3];
      let yaw = 0, speed = 0;
      const reset = () => {
        model.position.set((origin[0]+origin[3])/2,origin[1],(origin[2]+origin[5])/2);
        yaw = Math.atan2(next[0]+next[3]-origin[0]-origin[3], next[2]+next[5]-origin[2]-origin[5]);
        speed=0;
      };
      reset();
      const ray = new THREE.Raycaster(undefined,new THREE.Vector3(0,-1,0),0,6);
      const chase = new THREE.Vector3();
      let last = performance.now(), first=true;
      report("");
      renderer.setAnimationLoop(now=>{
        const dt=Math.min(0.05,(now-last)/1000); last=now;
        snowfall?.update(camera);
        if(held.delete("KeyR")) reset();
        const forward=held.has("KeyW")||held.has("ArrowUp"), back=held.has("KeyS")||held.has("ArrowDown");
        speed=THREE.MathUtils.clamp(speed+(forward?9:back?(speed>0?-16:-4):0)*dt,-8,55);
        speed*=Math.exp(-dt*(forward||back?0.09:0.6));
        const steer=Number(held.has("KeyA")||held.has("ArrowLeft"))-Number(held.has("KeyD")||held.has("ArrowRight"));
        yaw+=steer*dt*speed/(3+Math.abs(speed)*0.65);
        const x=model.position.x+Math.sin(yaw)*speed*dt,z=model.position.z+Math.cos(yaw)*speed*dt;
        ray.ray.origin.set(x,model.position.y+3,z);
        const hit=ray.intersectObjects(tiles.get(Math.floor(x/32)+","+Math.floor(z/32))??[],false)[0];
        if(hit) model.position.set(x,hit.point.y+0.015,z);
        else speed=0;
        model.rotation.y=yaw;
        chase.set(x-8*Math.sin(yaw),model.position.y+3.4,z-8*Math.cos(yaw));
        camera.position.lerp(chase,first?1:1-Math.exp(-dt*8)); first=false;
        camera.lookAt(x,model.position.y+1,z);
        if(speedDisplay.current) speedDisplay.current.value=Math.round(Math.abs(speed)*3.6)+" km/h";
        renderer.render(scene,camera);
      });
    }
    start().catch(err=>{if(!disposed) report(String(err.message ?? err));});
    return ()=>{
      disposed=true; abort.abort(); renderer.setAnimationLoop(null);
      if (snowBanks) {
        scene.remove(snowBanks);
        release(snowBanks);
      }
      if (snowfall) {
        scene.remove(snowfall.group);
        snowfall.dispose();
      }
      resize.disconnect(); window.removeEventListener("keydown",input); window.removeEventListener("keyup",input); window.removeEventListener("blur",clear);
      release(scene); renderer.dispose(); renderer.domElement.remove();
    };
  },[choice]);
  return <main style={{height:"100dvh",background:"#101317",color:"white",display:"flex",flexDirection:"column"}}>
    <header style={{display:"flex",alignItems:"center",gap:20,padding:"12px 20px",flexWrap:"wrap"}}>
      <a href={withBasePath("/")}>← Garage</a><h1>Free Roam · TownBig</h1>
      <select aria-label="Car" value={choice} onChange={e=>select(e.target.value)} style={{background:"#212830"}}>{driveable.map(c=><option key={c.id} value={c.id}>{c.title}</option>)}</select>
      <output ref={speedDisplay}/><span>WASD or arrows to drive · R to reset</span><span role="status">{status}</span>
    </header><div ref={mount} style={{flex:1,minHeight:0}}/></main>;
}

function release(root: THREE.Object3D) {
  root.traverse(obj=>{
    if(!(obj instanceof THREE.Mesh || obj instanceof THREE.LineSegments)) return;
    obj.geometry.dispose();
    for(const m of Array.isArray(obj.material)?obj.material:[obj.material]){
      for(const v of Object.values(m)) if(v instanceof THREE.Texture) v.dispose();
      m.dispose();
    }
  });
}
