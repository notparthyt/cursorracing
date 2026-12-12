"use client";

import { useEffect, useState } from "react";
import { openSteeringHostSocket, type SteeringPairingInfo } from "@/lib/input/steering-remote";

type HostState = "connecting" | "ready" | "offline";

export default function SteeringHostPanel() {
  const [state, setState] = useState<HostState>("connecting");
  const [info, setInfo] = useState<SteeringPairingInfo | null>(null);
  const [controller, setController] = useState(false);
  const [copyNotice, setCopyNotice] = useState("");

  useEffect(() => {
    let active = true;
    let retry: ReturnType<typeof setTimeout> | null = null;
    let socket: WebSocket | null = null;
    const connect = () => {
      if (!active) return;
      socket = openSteeringHostSocket();
      if (!socket) {
        setState("offline");
        retry = setTimeout(connect, 3000);
        return;
      }
      socket.onopen = () => {
        if (active) setState("ready");
      };
      socket.onmessage = (event) => {
        if (!active || typeof event.data !== "string") return;
        try {
          const message = JSON.parse(event.data) as
            | SteeringPairingInfo & { type: "pairing" }
            | { type: "controller-connected" | "controller-disconnected" };
          if (message.type === "pairing") {
            setInfo({ code: message.code, port: message.port, addresses: message.addresses });
          } else if (message.type === "controller-connected" || message.type === "controller-disconnected") {
            setController(message.type === "controller-connected");
          }
        } catch {
          return;
        }
      };
      socket.onerror = () => {
        if (active) setState("offline");
      };
      socket.onclose = () => {
        if (!active) return;
        setState("connecting");
        setController(false);
        retry = setTimeout(connect, 3000);
      };
    };
    connect();
    return () => {
      active = false;
      if (retry) clearTimeout(retry);
      socket?.close();
    };
  }, []);

  const copy = async (value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopyNotice("Copied to clipboard.");
    } catch (error) {
      console.warn("Could not copy steering pairing details:", error);
      setCopyNotice("Clipboard unavailable; select and copy the value manually.");
    }
  };

  return (
    <main className="min-h-screen bg-[#08090d] px-5 py-10 text-white sm:px-8">
      <section className="mx-auto max-w-3xl rounded-3xl border border-white/10 bg-[#11141b] p-6 shadow-2xl sm:p-10">
        <p className="text-sm font-semibold uppercase tracking-[0.24em] text-cyan-300">CursorRacing Companion</p>
        <h1 className="mt-3 text-3xl font-bold sm:text-4xl">Phone steering connection</h1>
        <p className="mt-3 max-w-2xl text-sm leading-6 text-slate-300">
          Keep this page and the race open on the same PC. Connect the phone to the same Wi-Fi network, then enter the
          PC address and pairing code in the Android companion app.
        </p>

        <div className="mt-8 flex items-center gap-3 rounded-xl border border-white/10 bg-black/30 px-4 py-3">
          <span className={`h-2.5 w-2.5 rounded-full ${state === "ready" ? "bg-emerald-400" : state === "offline" ? "bg-rose-400" : "bg-amber-300"}`} />
          <span className="text-sm">{state === "ready" ? "PC receiver connected" : state === "offline" ? "PC receiver not running" : "Connecting to PC receiver…"}</span>
          {controller && <span className="ml-auto rounded-full bg-emerald-400/15 px-3 py-1 text-xs text-emerald-200">Phone connected</span>}
        </div>

        {info ? (
          <div className="mt-6 grid gap-4 sm:grid-cols-[1fr_auto]">
            <div className="rounded-2xl border border-white/10 bg-black/30 p-5">
              <p className="text-xs uppercase tracking-widest text-slate-400">PC Wi-Fi address</p>
              {info.addresses.length ? (
                info.addresses.map((address) => (
                  <button key={address} type="button" onClick={() => void copy(address)} className="mt-2 block font-mono text-lg text-cyan-200 hover:text-white">
                    {address}
                  </button>
                ))
              ) : (
                <p className="mt-2 text-sm text-amber-200">No private IPv4 address found. Check that the PC is connected to Wi-Fi.</p>
              )}
              <p className="mt-4 text-xs text-slate-400">Receiver port {info.port} · tap an address to copy</p>
            </div>
            <div className="rounded-2xl border border-cyan-300/30 bg-cyan-300/5 p-5 text-center">
              <p className="text-xs uppercase tracking-widest text-slate-400">Pairing code</p>
              <button type="button" onClick={() => void copy(info.code)} className="mt-2 font-mono text-4xl font-bold tracking-[0.22em] text-cyan-200">
                {info.code}
              </button>
              <p className="mt-2 text-xs text-slate-400">tap to copy</p>
            </div>
          </div>
        ) : (
          <div className="mt-6 rounded-2xl border border-white/10 bg-black/30 p-5">
            <p className="font-semibold">Start the PC receiver</p>
            <code className="mt-3 block overflow-x-auto rounded-lg bg-black/40 p-3 text-sm text-cyan-100">
              cd E:\crcontroller\pc-server; npm start
            </code>
            <p className="mt-3 text-sm text-slate-400">Then reload this page if it does not connect automatically.</p>
          </div>
        )}
        {copyNotice && <p role="status" className="mt-3 text-xs text-slate-400">{copyNotice}</p>}

        <div className="mt-8 grid gap-4 text-sm text-slate-300 sm:grid-cols-3">
          <p className="rounded-xl bg-white/5 p-4"><strong className="block text-white">1. Same network</strong>Phone and PC must share Wi-Fi.</p>
          <p className="rounded-xl bg-white/5 p-4"><strong className="block text-white">2. Pair</strong>Enter the address and code in the app.</p>
          <p className="rounded-xl bg-white/5 p-4"><strong className="block text-white">3. Drive</strong>Open the race and keep the app connected.</p>
        </div>
      </section>
    </main>
  );
}
