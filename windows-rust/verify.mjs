import { spawn, execFileSync } from 'node:child_process';
import { once } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { chromium } from 'playwright-core';
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';

const exe = process.argv[2];
const quality = process.env.CR_QUALITY ?? 'medium';
assert.ok(['low','medium','high','ultra'].includes(quality));
const url = 'http://127.0.0.1:48731';
const track = process.env.CR_TRACK ?? 'nurburgring_gp_2016';
const car = process.env.CR_CAR;
if (!/^[a-z0-9_-]+$/.test(track) || (car && !/^[a-z0-9_-]+$/.test(car))) throw Error('Invalid CR_TRACK or CR_CAR');
const model = '/tracks/'+track+'/'+track+'.glb';
if (await fetch(url).catch(()=>null)) throw Error('Close running game first');
const start = performance.now();
const app = spawn(exe,['--no-browser'],{windowsHide:true});
const exit = once(app,'exit');
let browser;
try {
  let page;
  for (let i=0;i<600 && app.exitCode===null;i++) {
    page = await fetch(url+'/play').catch(()=>null);
    if (page) break;
    await delay(25);
  }
  assert.equal(page?.status,200);
  await page.text();
  console.log('launch through /play ms',Math.round(performance.now()-start));
  const reads=[];
  for(let i=0;i<6;i++) {
    const now=performance.now();
    const res=await fetch(url+model);
    assert.equal(res.status,200);
    let bytes=0;
    for await (const chunk of res.body) bytes+=chunk.length;
    assert.equal(bytes,Number(res.headers.get('content-length')));
    reads.push(Math.round(performance.now()-now));
  }
  console.log('full track reads ms',reads);
  console.log('shell CPU seconds, working set bytes',execFileSync('powershell.exe',['-NoProfile','-Command',
    '(Get-Process -Id '+app.pid+') | Select-Object CPU,WorkingSet64 | ConvertTo-Json -Compress'],{encoding:'utf8'}).trim());
  const index=await (await fetch(url+'/tracks/index.json')).json();
  console.log('circuits',index.length);
  for (const {id} of index) {
    const path='/tracks/'+id+'/'+id+'.glb';
    const r=await fetch(url+path,{headers:{Range:'bytes=0-11'}});
    assert.equal(r.status,206,path);
    const buf=Buffer.from(await r.arrayBuffer());
    assert.equal(buf.toString('ascii',0,4),'glTF');
    assert.equal(buf.readUInt32LE(8),Number(r.headers.get('content-range').split('/')[1]));
  }
  if(process.argv.includes('--all')) {
    const root='artifacts/native-game';
    assert.equal(index.length,JSON.parse(readFileSync(root+'/tracks/index.json')).length);
    for (const name of ['/.env','/api','/play.html.map','/C:/Windows']) assert.equal((await fetch(url+name)).status,404);
    assert.equal((await fetch(url+model,{headers:{Range:'bytes=9999999999-'}})).status,416);
  }
  browser=await chromium.launch({channel:'chrome'});
  const p=await browser.newPage({viewport:{width:1280,height:720}});
  const errors=new Set();
  p.on('pageerror',e=>errors.add((e.stack ?? e.message).slice(0,900)));
  p.on('response',r=>{if(r.status()>=400) errors.add(r.status()+' '+new URL(r.url()).pathname)});
  p.on('console',m=>{if(m.type()==='error') errors.add(m.text().slice(0,110))});
  await p.route('**/*',route=>route.request().url().startsWith(url+'/') ? route.continue() : route.abort());
  await p.addInitScript(quality=>{
    localStorage.setItem('bugesera.onboarded','1');
    localStorage.setItem('bugesera.auto_quality_on_v2','1');
    localStorage.setItem('bugesera.settings.v1',JSON.stringify({graphics:{quality,autoQuality:false}}));
  }, quality);
  const now=performance.now();
  const query = new URLSearchParams({profile:'',perf:'1',track});
  if (car) query.set('car', car);
  await p.goto(url+'/play?'+query,{waitUntil:'domcontentloaded'});
  const drive=p.getByRole('button',{name:/^drive\b/i}).first();
  // The garage can finish first. The circuit deliberately defers its warm-up
  // until Drive in that case, so waiting for assetsReady in the menu can hang.
  await drive.waitFor({state:'visible',timeout:90000});
  console.log('menu ms',Math.round(performance.now()-now));
  await drive.click({timeout:15000});
  await p.waitForFunction(()=>window.__lcSim?.state().assetsReady,null,{timeout:90000});
  console.log('drive ready ms',Math.round(performance.now()-now),await p.evaluate(()=>window.__lcSim?.state()));
  console.log('issues',[...errors].slice(0,10));
  console.log((await p.locator('body').innerText()).slice(0,420));
  await p.waitForFunction(()=>document.body.innerText.includes('LAP TIME'),null,{timeout:30000});
  const prefix='artifacts/'+exe.split(/[\\/]/).pop()+'-'+quality;
  await p.screenshot({path:prefix+'-start.png'});
  const overshoot = process.argv.includes('--overshoot');
  await p.evaluate(()=>{
    window.samples=[];
    window.frameTimes=[];
    requestAnimationFrame(function frame(t){
      window.frameTimes.push(t);
      requestAnimationFrame(frame);
    });
    setInterval(()=>{
      const t=window.__lcSim.session.getTelemetry();
      window.samples.push([t.trackDistanceM,t.lateralOffsetM,t.speedKmh,t.surface]);
    },500);
  });
  await p.keyboard.down('ArrowUp');
  await p.waitForTimeout(overshoot ? 10500 : 5200);
  await p.keyboard.up('ArrowUp');
  if (!overshoot) {
    await p.keyboard.down('ArrowDown');
    await p.waitForTimeout(3200);
    await p.keyboard.up('ArrowDown');
    await p.waitForTimeout(4100);
  }
  const samples=await p.evaluate(()=>window.samples);
  console.log('Browser frame intervals', await p.evaluate(()=>{
    const ts=window.frameTimes;
    const dt=ts.slice(1).map((v,i)=>v-ts[i]).sort((a,b)=>a-b);
    return {fps:Math.round(1000*dt.length/(ts.at(-1)-ts[0])), p95ms:Number(dt[Math.floor(dt.length*.95)].toFixed(1))};
  }));
  console.log('distance / lateral / km/h / surface',JSON.stringify(samples.map(s=>s.map(v=>typeof v==='number'?Math.round(v):v))));
  console.log('HUD',(await p.locator('body').innerText()).slice(0,280));
  console.log(await p.evaluate(()=>window.__lcPerfReport?.report('packaged').split('\n').slice(1).join('\n')));
  console.log('issues',[...errors].slice(0,12));
  await p.screenshot({path:prefix+(overshoot?'-overshoot':'')+'.png'});
  assert.ok(samples.some(([, ,speed])=>speed>25),'No acceleration observed');
  if (!overshoot) assert.ok(samples.every(([, , ,surface])=>surface==='asphalt'),'Left asphalt during grid launch');
  assert.ok((await p.locator('body').innerText()).includes('LAP TIME'), 'Drive did not enter the simulator');
  if (process.argv.includes('--all')) assert.equal(errors.size,0,'Unexpected errors during packaged drive');
} finally {
  await browser?.close();
  if(app.exitCode===null) app.kill();
  await exit;
}
