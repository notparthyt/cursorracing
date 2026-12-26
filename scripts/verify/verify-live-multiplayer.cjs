const WebSocket = require("ws");
const {randomBytes} = require("node:crypto");
const assert = require("node:assert/strict");
const base = "wss://cursorracing-multiplayer.cursorracing.workers.dev/api/rooms/";
function waitFor(ws, type) {
  return new Promise((resolve, reject) => {
    const timer=setTimeout(()=>finish(new Error("Timed out waiting for "+type)),10000);
    function finish(err, msg) {
      clearTimeout(timer); ws.off("message", onMessage); ws.off("error", onError);
      ws.off("unexpected-response", onResponse);
      if (err) reject(err); else resolve(msg);
    }
    function onMessage(data) {
      try { const msg=JSON.parse(data); if (msg.t===type) finish(null,msg); } catch {}
    }
    function onError(e) { finish(e); }
    function onResponse(_,res) { finish(new Error("HTTP "+res.statusCode)); res.resume(); ws.terminate(); }
    ws.on("message",onMessage); ws.on("error",onError); ws.on("unexpected-response",onResponse);
  });
}
async function check(origin, guestOrigin) {
  const code=randomBytes(3).toString("hex").toUpperCase();
  const token=randomBytes(18).toString("hex");
  const sockets=[];
  function open(role, origin) {
    const ws=new WebSocket(base+code+"?role="+role+(role==="host" ? "&token="+token : "")+"&v=5",{origin});
    sockets.push(ws); return ws;
  }
  try {
    const host=open("host",origin);
    const welcome=await waitFor(host,"welcome");
    const guest=open("guest",guestOrigin);
    const joined=await waitFor(guest,"welcome");
    const offer=waitFor(host,"signal");
    guest.send(JSON.stringify({t:"signal",data:{test:"offer"}}));
    const received=await offer;
    assert.equal(received.from,joined.id);
    const answer=waitFor(guest,"signal");
    host.send(JSON.stringify({t:"signal",to:joined.id,data:{test:"answer"}}));
    assert.equal((await answer).data.test,"answer");
    const turn=welcome.iceServers.some(s=>[s.urls].flat().some(u=>/^turns?:/.test(u)));
    console.log(JSON.stringify({origin,guestOrigin,room:"passed",signaling:"passed",turnProvided:turn}));
  } finally { sockets.forEach(s=>{s.on("error",()=>{});s.terminate()}); }
}
(async()=>{
  const web="https://cursorracing.vercel.app", desktop="http://127.0.0.1:48731";
  await check(web,web); await check(desktop,desktop); await check(desktop,web); await check(web,desktop);
})().catch(e=>{console.error(e.message);process.exitCode=1});

