const { chromium } = require("playwright-core");
const { randomBytes } = require("node:crypto");
(async () => {
 const browser=await chromium.launch({channel:"chrome",headless:true});
 try {
  const context=await browser.newContext();
  await context.route("https://cursorracing.vercel.app/__rtc_check",r=>r.fulfill({contentType:"text/html",body:"<!doctype html><title>RTC check</title>"}));
  const host=await context.newPage(), guest=await context.newPage();
  await Promise.all([host.goto("https://cursorracing.vercel.app/__rtc_check"),guest.goto("https://cursorracing.vercel.app/__rtc_check")]);
  const code=randomBytes(3).toString("hex").toUpperCase(), token=randomBytes(18).toString("hex");
  async function start(page,role) {
   return page.evaluate(({code,token,role})=>new Promise((resolve,reject)=>{
    const ws=new WebSocket("wss://cursorracing-multiplayer.cursorracing.workers.dev/api/rooms/"+code+"?role="+role+(role==="host"?"&token="+token:"")+"&v=5");
    let pc, peer, queue=[];
    const send=(data,to)=>ws.send(JSON.stringify({t:"signal",data,...(to?{to}:{})}));
    window.result=new Promise((ok,fail)=>{window.finish=ok;window.fail=fail});
    ws.onerror=()=>reject(Error("socket failed"));
    ws.onmessage=async e=>{
     try {
      const m=JSON.parse(e.data);
      if(m.t==="welcome") {
       pc=new RTCPeerConnection({iceServers:m.iceServers,iceTransportPolicy:"relay"});
       window.pc=pc;
       pc.onicecandidate=e=>{if(e.candidate)send({candidate:e.candidate.toJSON()},role==="host"?peer:undefined)};
       pc.onconnectionstatechange=()=>{if(pc.connectionState==="failed")window.fail(Error("RTC failed"))};
       if(role==="host") pc.ondatachannel=e=>{e.channel.onmessage=()=>e.channel.send("pong")};
       else {
        const dc=pc.createDataChannel("test");
        dc.onopen=()=>dc.send("ping");
        dc.onmessage=e=>window.finish(e.data==="pong");
        await pc.setLocalDescription(await pc.createOffer());
        send({description:pc.localDescription.toJSON()});
       }
       resolve(true);
      } else if(m.t==="signal" && pc) {
       if(m.from) peer=m.from;
       const d=m.data;
       if(d.description) {
        await pc.setRemoteDescription(d.description);
        for(const c of queue) await pc.addIceCandidate(c);
        queue=[];
        if(d.description.type==="offer") {
         await pc.setLocalDescription(await pc.createAnswer());
         send({description:pc.localDescription.toJSON()},peer);
        }
       } else if(d.candidate) {
        if(pc.remoteDescription) await pc.addIceCandidate(d.candidate); else queue.push(d.candidate);
       }
      }
     } catch(err) { window.fail(err); reject(err); }
    };
   }),{code,token,role});
  }
  await start(host,"host"); await start(guest,"guest");
  const ok=await guest.evaluate(()=>Promise.race([window.result,new Promise((_,reject)=>setTimeout(()=>reject(Error("relay timeout")),35000))]));
  console.log(JSON.stringify({relayDataChannel:ok}));
  if(!ok)process.exitCode=1;
 } finally {await browser.close()}
})().catch(e=>{console.error(e.message);process.exitCode=1});

