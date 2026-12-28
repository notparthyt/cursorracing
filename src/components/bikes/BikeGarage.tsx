"use client";
import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import tracks from "../../../public/tracks/index.json";
import { trackListed } from "@/lib/hosted-content";
import { withBasePath } from "@/lib/base-path";
import { BIKE_PAINTS } from "@/lib/bikes/bike-model";
import type { BikeInput } from "@/lib/bikes/bike-physics";
import type { BikeFrame, BikeRemote } from "@/lib/bikes/bike-session";
import type { MultiplayerSyncManager } from "@/lib/sim/multiplayer-sync";
import type { RawTrackJson } from "@/lib/track-json";
import { BikeAudio } from "@/lib/bikes/bike-audio";

const circuits = tracks.filter(t => trackListed(t.id)).sort((a,b) => a.name.localeCompare(b.name));
const zero = (): BikeInput => ({ throttle: 0, frontBrake: 0, rearBrake: 0, steer: 0 });
export function BikeGarage() {
  const [trackId, setTrack] = useState(circuits.find(t => t.id === "nurburgring_gp_2016")?.id ?? circuits[0]?.id ?? "");
  const [paint, setPaint] = useState(0), [ai, setAi] = useState(3);
  const [running, setRunning] = useState(false), [loading, setLoading] = useState(false);
  const [error, setError] = useState(""), [code, setCode] = useState(""), [joinCode, setJoinCode] = useState("");
  const [connection, setConnection] = useState("Offline");
  const [frame, setFrame] = useState<BikeFrame | null>(null);
  const [sound, setSound] = useState(true);
  const audio = useRef<BikeAudio | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null), keys = useRef(new Set<string>());
  const touch = useRef<BikeInput>(zero()), manager = useRef<MultiplayerSyncManager | null>(null);
  const remotes = useRef(new Map<string, BikeRemote>());
  const input = (): BikeInput => ({
    throttle: keys.current.has("KeyW") || keys.current.has("ArrowUp") ? 1 : touch.current.throttle,
    frontBrake: keys.current.has("KeyS") || keys.current.has("ArrowDown") ? 1 : touch.current.frontBrake,
    rearBrake: keys.current.has("KeyQ") ? 1 : touch.current.rearBrake,
    steer: (keys.current.has("KeyD") || keys.current.has("ArrowRight") ? 1 : 0) -
      (keys.current.has("KeyA") || keys.current.has("ArrowLeft") ? 1 : 0) || touch.current.steer
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === "INPUT" || (e.target as HTMLElement)?.tagName === "SELECT") return;
      keys.current.add(e.code);
      if (running && ["ArrowUp","ArrowDown","ArrowLeft","ArrowRight","Space"].includes(e.code)) e.preventDefault();
    };
    const up = (e: KeyboardEvent) => keys.current.delete(e.code);
    const blur = () => { keys.current.clear(); touch.current = zero(); };
    window.addEventListener("keydown", down); window.addEventListener("keyup", up); window.addEventListener("blur", blur);
    return () => { window.removeEventListener("keydown", down); window.removeEventListener("keyup", up); window.removeEventListener("blur", blur); blur(); };
  }, [running]);
  useEffect(() => () => { manager.current?.dispose(); manager.current = null; audio.current?.dispose(); audio.current = null; }, []);
  function enableAudio() {
    try { if (!audio.current) audio.current = new BikeAudio(); } catch { /* Audio is optional on unsupported devices. */ }
  }
  function leaveRoom() {
    manager.current?.dispose(); manager.current = null; remotes.current.clear();
    setCode(""); setConnection("Offline");
  }
  async function room(host: boolean) {
    if (!running) return;
    const target = joinCode.trim().toUpperCase();
    if (!host && !/^B[A-Z2-9]{5}$/.test(target)) { setError("Enter a six-character bike room code beginning with B."); return; }
    leaveRoom(); setError("");
    try {
      const { MultiplayerSyncManager: Sync } = await import("@/lib/sim/multiplayer-sync");
      const sync = new Sync(); manager.current = sync;
      sync.setIdentity({ name: "Rider", code: "BIK", color: "#d7162c" }, undefined, trackId);
      sync.onStatusChange = s => { setConnection(s.statusText); if (s.roomCode) setCode(s.roomCode); };
      sync.onPeerState = packet => {
        if (!/^bike:[0-3]$/.test(packet.liveryId ?? "")) return;
        if (packet.trackId !== trackId) { setError("Both riders must select the same circuit before joining."); return; }
        remotes.current.set(packet.peerId, { packet, received: performance.now() });
      };
      setConnection("Connecting");
      if (host) {
        const suffix = Sync.generateRoomCode().slice(0, 5);
        const result = sync.hostRoom("B" + suffix);
        if (!result) throw new Error("WebRTC is unavailable in this browser.");
        setCode(result);
      } else { setCode(target); sync.joinRoom(target); }
    } catch (e) { leaveRoom(); setError(e instanceof Error ? e.message : "Could not open room."); }
  }
  useEffect(() => {
    if (!running || !canvas.current) return;
    let cancelled = false, stop: (() => void) | undefined;
    const el = canvas.current;
    setLoading(true);
    const circuit = circuits.find(t => t.id === trackId);
    if (!circuit) { setError("Circuit unavailable."); setRunning(false); setLoading(false); return; }
    Promise.all([
      fetch(withBasePath(circuit.dataUrl)).then(r => { if (!r.ok) throw new Error("Circuit download failed."); return r.json() as Promise<RawTrackJson>; }),
      import("@/lib/bikes/bike-session")
    ]).then(([raw, { startBikeSession }]) => {
      if (cancelled) return;
      stop = startBikeSession({ canvas: el, raw, trackId, paint, ai, input, remotes: remotes.current,
        frame: f => { setFrame(f); audio.current?.update(f.rpm, f.speed); },
        network: p => { manager.current?.update(performance.now(), p); } });
      setLoading(false);
    }).catch(e => { if (!cancelled) { setLoading(false); setRunning(false); setError(String(e.message ?? e)); } });
    return () => { cancelled = true; stop?.(); };
    // The session is recreated only when starting or changing its configuration.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [running, trackId, paint, ai]);
  function end() { leaveRoom(); audio.current?.dispose(); audio.current = null; setRunning(false); setFrame(null); setError(""); keys.current.clear(); }
  function touchButton(label: string, field: keyof BikeInput, value: number) {
    return <button className="rounded-lg bg-black/60 px-4 py-3 text-sm font-bold touch-none"
      onPointerDown={e => { e.currentTarget.setPointerCapture(e.pointerId); touch.current[field] = value; }}
      onPointerUp={() => { touch.current[field] = 0; }} onPointerCancel={() => { touch.current[field] = 0; }}>{label}</button>;
  }
  return running ? <div className="relative h-dvh overflow-hidden">
    <canvas ref={canvas} className="block h-full w-full" />
    {loading && <div className="absolute inset-0 grid place-items-center bg-[#0b0e12]">Loading circuit…</div>}
    <div className="absolute left-4 top-4 rounded-xl bg-black/70 p-4 font-mono">
      <div className="text-3xl font-bold">{Math.round(frame?.speed ?? 0)} <span className="text-sm">km/h</span></div>
      <div>Gear {frame?.gear ?? 1} · {Math.round(frame?.rpm ?? 4000)} rpm</div>
      <div>Lean {Math.round(frame?.lean ?? 0)}° · Lap {frame?.lap ?? 1}</div>
      <div className="text-xs text-slate-300">Tyres {Math.round(frame?.frontTemp ?? 65)}° / {Math.round(frame?.rearTemp ?? 65)}°</div>
      {frame?.fallen && <div className="text-orange-400">Rider down · recovering</div>}
    </div>
    <div className="absolute right-4 top-4 w-64 space-y-2 rounded-xl bg-black/75 p-3 text-sm">
      <button onClick={end} className="w-full rounded-lg bg-red-600 px-3 py-2 font-bold">End session</button>
      <button onClick={() => { if (sound) { audio.current?.dispose(); audio.current = null; } else enableAudio(); setSound(!sound); }}
        className="text-slate-300 underline">Engine sound {sound ? "on" : "off"}</button>
      <div className="text-slate-300">Bike multiplayer · {connection}</div>
      <div className="text-xs text-slate-400">Both riders select the same circuit.</div>
      {code ? <div className="flex items-center justify-between"><b className="font-mono">{code}</b><button onClick={leaveRoom} className="underline">Leave</button></div> :
        <><button onClick={() => void room(true)} className="w-full rounded bg-slate-700 p-2">Host room</button>
        <div className="flex gap-1"><input value={joinCode} onChange={e => setJoinCode(e.target.value.toUpperCase())} placeholder="Room code" maxLength={6} className="min-w-0 flex-1 rounded bg-slate-800 p-2" />
        <button onClick={() => void room(false)} className="rounded bg-slate-700 px-2">Join</button></div></>}
      {error && <div role="alert" className="text-red-300">{error}</div>}
    </div>
    <div className="absolute bottom-4 left-4 hidden gap-2 pointer-coarse:flex">{touchButton("Left","steer",-1)}{touchButton("Right","steer",1)}</div>
    <div className="absolute bottom-4 right-4 hidden gap-2 pointer-coarse:flex">{touchButton("Brake","frontBrake",1)}{touchButton("Gas","throttle",1)}</div>
    <div className="absolute bottom-4 left-1/2 -translate-x-1/2 rounded bg-black/65 px-3 py-2 text-xs text-slate-200 pointer-coarse:hidden">W / ↑ throttle · S / ↓ front brake · Q rear brake · A D steer</div>
  </div> : <div className="mx-auto max-w-5xl px-5 py-10">
    <Link href="/" className="text-sm text-slate-400 hover:text-white">← CursorRacing</Link>
    <div className="mt-8 border-b border-slate-700 pb-6">
      <p className="text-xs font-bold uppercase tracking-[0.25em] text-red-400">Two wheels</p>
      <h1 className="mt-2 text-4xl font-black italic uppercase sm:text-6xl">Moto Garage</h1>
      <p className="mt-3 text-slate-400">GP-style motorcycles · independent handling and rider simulation</p>
    </div>
    <div className="mt-6 grid gap-5 md:grid-cols-2">
      <section className="rounded-2xl border border-slate-700 bg-[#141920] p-5">
        <h2 className="text-xl font-bold">Bike paint</h2>
        <div className="mt-4 grid grid-cols-2 gap-2">{BIKE_PAINTS.map((p,i) =>
          <button key={p.id} onClick={() => setPaint(i)} aria-pressed={paint === i}
            className={`flex items-center gap-3 rounded-lg border p-3 text-left ${paint === i ? "border-red-500 bg-red-950/30" : "border-slate-700"}`}>
            <span className="h-8 w-8 rounded-full border border-white/20" style={{background: "#" + p.color.toString(16).padStart(6,"0")}} />{p.name}
          </button>)}</div>
      </section>
      <section className="space-y-4 rounded-2xl border border-slate-700 bg-[#141920] p-5">
        <h2 className="text-xl font-bold">Session</h2>
        <label className="block text-sm text-slate-300">Circuit
          <select value={trackId} onChange={e => setTrack(e.target.value)} className="mt-1 block w-full rounded-lg border border-slate-600 bg-[#0b0e12] p-3">
            {circuits.map(t => <option key={t.id} value={t.id}>{t.name} · {t.layout}</option>)}
          </select>
        </label>
        <label className="block text-sm text-slate-300">AI riders
          <select value={ai} onChange={e => setAi(Number(e.target.value))} className="mt-1 block w-full rounded-lg border border-slate-600 bg-[#0b0e12] p-3">
            {[0,1,2,3,4,5,6].map(n => <option key={n} value={n}>{n}</option>)}
          </select>
        </label>
        <button onClick={() => { if (sound) enableAudio(); setError(""); setRunning(true); }} className="w-full rounded-lg bg-red-600 p-3 font-bold uppercase hover:bg-red-500">Start ride</button>
        {error && <p role="alert" className="text-red-300">{error}</p>}
      </section>
    </div>
    <p className="mt-5 text-sm text-slate-400">W / ↑ throttle · S / ↓ front brake · Q rear brake · A D steer. Host or join a bike room after starting.</p>
  </div>;
}
