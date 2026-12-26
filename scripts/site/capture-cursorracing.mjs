import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdirSync, writeFileSync } from "node:fs";
import { chromium } from "playwright-core";
import { setTimeout as delay } from "node:timers/promises";

const exe = process.env.CURSORRACING_CAPTURE_EXE || "E:/CursorRacing/packages/CursorRacing-Rust-0179a319.exe";
const work = process.env.CURSORRACING_CAPTURE_DIR || "E:/CursorRacing/task-temp/capture";
mkdirSync(work, {recursive:true});
const host = spawn(exe, ["--no-browser"], {windowsHide:true, stdio:"ignore"});
const ended = once(host,"exit");
let browser;
try {
  const origin="http://127.0.0.1:48731";
  for (let i=0;i<200;i++) { if (await fetch(origin+"/play",{method:"HEAD"}).catch(()=>null)) break; await delay(100); }
  browser=await chromium.launch({channel:"chrome",headless:true,args:["--enable-gpu","--ignore-gpu-blocklist"]});
  const tracks=process.env.CURSORRACING_CAPTURE_TRACKS?.split(",") || ["interlagos_f1_2023","spa_fenryr_2025","abu_dhabi_2024"];
  for (const track of tracks) {
    const context=await browser.newContext({viewport:{width:1280,height:720},deviceScaleFactor:1,serviceWorkers:"block"});
    const page=await context.newPage();
    const camera = track === "interlagos_f1_2023" ? "chase" : track === "spa_fenryr_2025" ? "tv_side" : "chase_low";
    await page.addInitScript((camera)=>{
      localStorage.setItem("bugesera.onboarded","1");
      localStorage.setItem("bugesera.auto_quality_on_v2","1");
      localStorage.setItem("bugesera.settings.v1",JSON.stringify({camera,racingLine:false,hud:{virtualMirror:"off",showPlayerNames:false},graphics:{quality:"high",autoQuality:false},race:{opponents:5,startMode:"standing"}}));
    }, camera);
    console.log("Loading",track);
    await page.goto(origin+"/play?profile&track="+track+"&car=hyper-rb22",{waitUntil:"domcontentloaded",timeout:120000});
    const race=page.getByRole("button",{name:/^race ai/i}).first();
    await race.waitFor({timeout:120000});
    await race.click();
    const start=page.getByRole("button",{name:/^start race/i}).first();
    await start.waitFor({timeout:30000});
    await start.click();
    await page.waitForFunction(()=>window.__lcSim?.state().assetsReady && window.__lcSim.session.race.kind==="ai" && window.__lcSim.session.race.field.status().phase==="racing",null,{timeout:150000});
    await page.evaluate(()=>window.__lcSim.session.toggleAutopilot());
    await page.keyboard.press("h");
    const dir=work+"/"+track; mkdirSync(dir,{recursive:true});
    const cdp=await context.newCDPSession(page);
    const times=[];
    let n=0;
    cdp.on("Page.screencastFrame",({data,sessionId,metadata})=>{
      const name=String(n++).padStart(5,"0")+".jpg";
      writeFileSync(dir+"/"+name,Buffer.from(data,"base64"));
      times.push({name,time:metadata.timestamp || Date.now()/1000});
      void cdp.send("Page.screencastFrameAck",{sessionId}).catch(()=>{});
    });
    await cdp.send("Page.startScreencast",{format:"jpeg",quality:88,maxWidth:1280,maxHeight:720,everyNthFrame:2});
    for(let i=0;i<3;i++) {
      await delay(3000);
      await page.screenshot({path:dir+"/still-"+i+".jpg",type:"jpeg",quality:95,timeout:30000});
    }
    await cdp.send("Page.stopScreencast");
    writeFileSync(dir+"/frames.json",JSON.stringify(times));
    console.log("Captured",track,n,"frames");
    await context.close();
  }
} finally {
  await browser?.close();
  host.kill();
  await ended;
}
