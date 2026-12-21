// node --import tsx scripts/verify/browser-room.mjs [--baton PATH_TO_PRIVATE_ENV]
// Run real game clients on separate Chrome storage partitions. Only the Workers
// socket adapter and storage are local stand-ins. No public signaling broker.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';
import { once } from 'node:events';
import assert from 'node:assert/strict';
import { WebSocketServer } from 'ws';
import { build } from 'esbuild';
import { chromium } from 'playwright-core';
import { RoomServer } from '../../cloudflare/api/room.ts';
import { turnConfigured } from '../../cloudflare/api/turn.ts';
import { FakeSocket, fakeState } from '../lib/fake-cloudflare.ts';

const live = process.argv[2] === '--baton';
const env = {};
if (live) {
  const vars = process.argv[3] ? parseEnv(readFileSync(process.argv[3], 'utf8')) : process.env;
  env.BATON_HOST = vars.BATON_HOST || 'global.turn.getbaton.io';
  env.BATON_PROJECT = vars.BATON_PROJECT;
  env.BATON_TURN_SECRET = vars.BATON_TURN_SECRET;
  if (!turnConfigured(env) || !/^(?:[a-z0-9-]+\.)+turn\.getbaton\.io$/i.test(env.BATON_HOST))
    throw Error('Expected private Baton project, TURN secret and dashboard relay hostname');
}
globalThis.WebSocketRequestResponsePair = class {};
const room = new RoomServer(fakeState(), env);
const bundle = await build({
  stdin: { resolveDir: process.cwd(), contents: `
    import { MultiplayerSyncManager } from './src/lib/sim/multiplayer-sync';
    import { encodeState, stateInfoJson } from './src/lib/net/state-codec';
    window.encodeState = p => encodeState(p, stateInfoJson(p));
    window.manager = new MultiplayerSyncManager();
    window.peer = () => [...manager.rtcPeers.values()][0];
    window.received = [];
    manager.onPeerState = p => received.push(p.trackS);
  ` },
  define: { 'process.env.NEXT_PUBLIC_ONLINE_API': '"/api"', 'process.env': '{}' },
  write: false, bundle: true, platform: 'browser', logLevel: 'silent',
});
const server = createServer((req, res) => {
  if (req.url.split('?')[0] === '/api/config') res.writeHead(200, {'Content-Type':'application/json'}).end(JSON.stringify({rooms:true,relay:live,board:false}));
  else res.writeHead(200, {'Content-Type':'text/html','Content-Security-Policy':"connect-src 'self'"}).end('<title>CursorRacing room test</title>');
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const origin = 'http://127.0.0.1:' + server.address().port;
const sockets = new WebSocketServer({ server, path: '/api/rooms/CRTEST', verifyClient: info => info.origin === origin });
let opened = false;
sockets.on('connection', (socket, req) => {
  const q = new URL(req.url, origin).searchParams;
  const adapter = new FakeSocket();
  adapter.send = data => socket.send(data);
  adapter.close = code => socket.close(code);
  const role = q.get('role');
  let queue = room.connect(role, q.get('token'), adapter, 'private', Number(q.get('v'))).then(() => {
    if (role === 'host') opened = true;
  });
  socket.on('message', (data, binary) => {
    queue = queue.then(() => room.webSocketMessage(adapter, binary ? Uint8Array.from(data).buffer : data.toString()));
  });
});
let browser;
try {
  const clean = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/BATON/i.test(k)));
  browser = await chromium.launch({ channel: 'chrome', env: clean });
  const pages = [await browser.newPage(), await browser.newPage()];
  for (const page of pages) {
    page.on('pageerror', e => console.log('Client error', e.name, e.stack?.split('\n')[1]?.slice(0,120)));
    page.on('websocket', ws => console.log('Signaling', new URL(ws.url()).pathname));
    await page.goto(origin);
    await page.evaluate(force => {
      const RTC = RTCPeerConnection;
      window.RTCPeerConnection = class extends RTC {
        constructor(config) {
          const servers = config.iceServers.filter(s => s.credential);
          if (force && servers.length !== 1) throw Error('Missing Baton credentials');
          super({iceServers: force ? servers : [], iceTransportPolicy: force ? 'relay' : 'all'});
        }
      };
    }, live);
    await page.addScriptTag({content: bundle.outputFiles[0].text});
  }
  await pages[0].evaluate(() => manager.hostRoom('CRTEST'));
  for (let i = 0; i < 100 && !opened; i++) await new Promise(r => setTimeout(r, 50));
  assert.ok(opened, 'Host failed to open the room');
  await pages[1].evaluate(() => manager.joinRoom('CRTEST'));
  await Promise.all(pages.map(p => p.waitForFunction(() =>
    peer()?.dc?.readyState === 'open' && peer()?.ctl?.readyState === 'open', null, {timeout: 30000})));
  for (const [i,p] of pages.entries()) {
    const types = await p.evaluate(async i => {
      const {pc, dc} = peer();
      const stats = await pc.getStats();
      const transport = [...stats.values()].find(s => s.type === 'transport' && s.selectedCandidatePairId);
      const pair = stats.get(transport.selectedCandidatePairId);
      dc.send(encodeState({peerId:manager.localPeerId,timestampMs:performance.now(),seq:1,
        pos:[0,0,0],quat:[0,0,0,1],linVel:[0,0,0],angVel:[0,0,0],steerAngle:0,
        throttle:1,brake:0,wheelRPMs:[0,0,0,0],trackS:100+i,speedKmh:40,
        driverCode:'TST',teamColorHex:'#223344'}));
      return [stats.get(pair.localCandidateId).candidateType,stats.get(pair.remoteCandidateId).candidateType];
    }, i);
    console.log('Peer', i, 'selected', types.join('/'));
    if (live) assert.deepEqual(types, ['relay','relay']);
  }
  await Promise.all(pages.map((p,i) => p.waitForFunction(s => received.includes(s), 101-i, {timeout:5000})));
  console.log('PASS', live ? 'Baton relay-only' : 'direct WebRTC', 'both control channels open and binary telemetry decoded in both directions');
} finally {
  await browser?.close();
  for (const socket of sockets.clients) socket.terminate();
  sockets.close();
  server.close();
}
