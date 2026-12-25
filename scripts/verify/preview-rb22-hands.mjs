import { build } from 'esbuild';
import { createServer } from 'node:http';
import { createReadStream, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';

const source = `
import * as T from 'three';
import {loadRB22Template,buildRB22Car} from './src/f1/rb22.mjs';
const r=new T.WebGLRenderer({antialias:true,preserveDrawingBuffer:true});
r.setSize(900,550);document.body.append(r.domElement);document.body.style.margin='0';
const s=new T.Scene();s.background=new T.Color(0x252a32);
s.add(new T.HemisphereLight(0xffffff,0x777777,2));
const light=new T.DirectionalLight(0xffffff,3);light.position.set(2,4,3);s.add(light);
const v=buildRB22Car(await loadRB22Template('/model.glb'),{wheelbase:3.6,frontWeight:.46},{originalLivery:true});
const c=new T.Group(),d=new T.Group();s.add(v.group,c);c.add(d);s.updateMatrixWorld(true);
c.attach(v.body);for(const x of v.driver)d.attach(x);s.updateMatrixWorld(true);v.updateArms();
const under=(o,p)=>{for(;o;o=o.parent)if(o===p)return true;return false};
s.traverse(o=>{if(o.isMesh&&((!under(o,v.steeringWheel)&&!v.driver.some(d=>under(o,d)))||/F1_[126]_M_|Glass_M_/.test(o.name)))o.visible=false});
const w=v.steeringWheel,cam=new T.PerspectiveCamera(58,900/550,.01,30);
w.updateWorldMatrix(true,false,true);cam.position.copy(w.localToWorld(new T.Vector3(-.48,.22,0)));
cam.up.set(0,1,0).transformDirection(w.matrixWorld);cam.lookAt(w.localToWorld(new T.Vector3(0,0,0)));
window.pose=(deg)=>{c.rotation.set(.03,0,.07);w.rotation.x=deg*Math.PI/180;v.updateArms();s.updateMatrixWorld(true);r.render(s,cam)};
window.pose(0);window.ready=true;`;
const bundle = await build({stdin:{contents:source,resolveDir:process.cwd(),loader:'js'},bundle:true,format:'esm',write:false,
  define:{'process.env.NEXT_PUBLIC_GITHUB_PAGES':'"0"'}});
const server=createServer((req,res)=>{
  if(req.url==='/model.glb'){res.setHeader('Content-Type','model/gltf-binary');createReadStream('public/cars/hyper-rb22/model/redbull22.glb').pipe(res);}
  else if(req.url==='/app.js'){res.setHeader('Content-Type','text/javascript');res.end(bundle.outputFiles[0].contents);}
  else {res.setHeader('Content-Type','text/html');res.end('<script type="module" src="/app.js"></script>');}
});
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let browser;
try {
  browser=await chromium.launch({executablePath:'C:/Program Files/Google/Chrome/Application/chrome.exe',headless:true,args:['--enable-gpu','--ignore-gpu-blocklist']});
  const page=await browser.newPage({viewport:{width:900,height:550}});
  await page.goto('http://127.0.0.1:'+server.address().port);
  await page.waitForFunction(()=>window.ready,null,{timeout:60000});
  mkdirSync('artifacts/hand-check',{recursive:true});
  for(const angle of [0,154,160,-160]){
    await page.evaluate(a=>window.pose(a),angle);
    await page.screenshot({path:'artifacts/hand-check/'+angle+'.png'});
  }
} finally {await browser?.close();server.close();}
