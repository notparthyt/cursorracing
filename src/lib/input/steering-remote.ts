import type { CarTelemetry } from "@/types/f1";

const STEERING_WS_URL = "ws://127.0.0.1:18501/steering?role=host";
const INPUT_TIMEOUT_MS = 180;
const TELEMETRY_INTERVAL_MS = 1000 / 30;
const EDGE_BUTTONS = ["shiftUp", "shiftDown"] as const;

export interface SteeringRemoteInput {
  steer: number;
  throttle: number;
  brake: number;
  shiftUp: boolean;
  shiftDown: boolean;
  boost: boolean;
  overtake: boolean;
}

export interface SteeringPairingInfo {
  code: string;
  port: number;
  addresses: string[];
}

type SteeringHostMessage =
  | { type: "pairing"; code: string; port: number; addresses: string[] }
  | { type: "controller-connected" | "controller-disconnected" }
  | {
      type: "input";
      steer: number;
      throttle: number;
      brake: number;
      buttons?: Partial<Record<"shiftUp" | "shiftDown" | "boost" | "overtake", boolean>>;
    };

type SteeringTelemetry = Pick<
  CarTelemetry,
  | "speedKmh"
  | "rpm"
  | "gear"
  | "steering"
  | "steerInput"
  | "steerLockDeg"
  | "throttle"
  | "brake"
  | "lapCount"
  | "currentLapTimeMs"
  | "bestLapTimeMs"
  | "lapInvalid"
  | "ersBatteryPercent"
  | "mgukPowerKw"
  | "f12026"
>;

export function openSteeringHostSocket(): WebSocket | null {
  if (process.env.NEXT_PUBLIC_CURSORRACING_LOCAL === "1" || typeof WebSocket === "undefined") return null;
  try {
    return new WebSocket(STEERING_WS_URL);
  } catch {
    return null;
  }
}

class SteeringRemote {
  private socket: WebSocket | null = null;
  private lastConnectAt = -Infinity;
  private lastTelemetryAt = -Infinity;
  private inputAt = -Infinity;
  private latestInput: SteeringRemoteInput | null = null;
  private previousButtons = { shiftUp: false, shiftDown: false };
  private pendingEdges = new Set<(typeof EDGE_BUTTONS)[number]>();
  private readonly listeners = new Set<() => void>();
  private pairingInfo: SteeringPairingInfo | null = null;
  private connected = false;
  private controllerConnected = false;

  connect(nowMs = performance.now()): void {
    if (typeof window === "undefined") return;
    if (this.socket && (this.socket.readyState === WebSocket.CONNECTING || this.socket.readyState === WebSocket.OPEN)) return;
    if (nowMs - this.lastConnectAt < 3000) return;
    this.lastConnectAt = nowMs;
    const socket = openSteeringHostSocket();
    if (!socket) return;
    this.socket = socket;
    socket.onopen = () => {
      if (this.socket !== socket) return;
      this.connected = true;
      this.notify();
    };
    socket.onmessage = (event) => {
      if (this.socket !== socket || typeof event.data !== "string") return;
      let message: SteeringHostMessage;
      try {
        message = JSON.parse(event.data) as SteeringHostMessage;
      } catch {
        return;
      }
      if (message.type === "pairing" && /^\d{8}$/.test(message.code) && Number.isInteger(message.port) && Array.isArray(message.addresses)) {
        this.pairingInfo = { code: message.code, port: message.port, addresses: message.addresses.filter((ip) => typeof ip === "string") };
        this.notify();
      } else if (message.type === "controller-connected" || message.type === "controller-disconnected") {
        this.controllerConnected = message.type === "controller-connected";
        if (!this.controllerConnected) this.clearInput();
        this.notify();
      } else if (message.type === "input") {
        this.receiveInput(message, performance.now());
      }
    };
    socket.onerror = () => {
      if (this.socket !== socket) return;
      this.connected = false;
      this.notify();
    };
    socket.onclose = () => {
      if (this.socket !== socket) return;
      this.socket = null;
      this.connected = false;
      this.controllerConnected = false;
      this.clearInput();
      this.notify();
    };
  }

  private receiveInput(message: Extract<SteeringHostMessage, { type: "input" }>, nowMs: number): void {
    const { steer, throttle, brake } = message;
    if (![steer, throttle, brake].every(Number.isFinite) || steer < -1 || steer > 1 || throttle < 0 || throttle > 1 || brake < 0 || brake > 1) return;
    const buttons = message.buttons ?? {};
    for (const button of EDGE_BUTTONS) {
      const down = buttons[button] === true;
      if (down && !this.previousButtons[button]) this.pendingEdges.add(button);
      this.previousButtons[button] = down;
    }
    this.latestInput = {
      steer,
      throttle,
      brake,
      shiftUp: false,
      shiftDown: false,
      boost: buttons.boost === true,
      overtake: buttons.overtake === true,
    };
    this.inputAt = nowMs;
  }

  read(nowMs = performance.now()): SteeringRemoteInput | null {
    if (!this.latestInput || nowMs - this.inputAt > INPUT_TIMEOUT_MS) {
      this.clearInput();
      return null;
    }
    const input = {
      ...this.latestInput,
      shiftUp: this.pendingEdges.has("shiftUp"),
      shiftDown: this.pendingEdges.has("shiftDown"),
    };
    this.pendingEdges.clear();
    return input;
  }

  publishTelemetry(
    telemetry: SteeringTelemetry,
    impactMs: number,
    maxRpm: number,
    revRange: readonly [number, number],
    deltaS: number | null
  ): void {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    const nowMs = performance.now();
    if (nowMs - this.lastTelemetryAt < TELEMETRY_INTERVAL_MS) return;
    this.lastTelemetryAt = nowMs;
    this.socket.send(
      JSON.stringify({
        type: "telemetry",
        speedKmh: telemetry.speedKmh,
        rpm: telemetry.rpm,
        gear: telemetry.gear,
        maxRpm,
        revStart: revRange[0],
        revFull: revRange[1],
        lapCount: telemetry.lapCount,
        currentLapTimeMs: telemetry.currentLapTimeMs,
        ...(telemetry.bestLapTimeMs === null ? {} : { bestLapTimeMs: telemetry.bestLapTimeMs }),
        ...(deltaS === null ? {} : { deltaS }),
        lapInvalid: telemetry.lapInvalid === true,
        ersBatteryPercent: telemetry.ersBatteryPercent,
        mgukPowerKw: telemetry.mgukPowerKw,
        hasErs: telemetry.f12026?.hasErs ?? true,
        steering: telemetry.steering,
        steerInput: telemetry.steerInput ?? 0,
        steerLockDeg: telemetry.steerLockDeg ?? 30,
        throttle: telemetry.throttle,
        brake: telemetry.brake,
        impact: Math.max(0, Math.min(100, impactMs)),
      })
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getPairingInfo(): SteeringPairingInfo | null {
    return this.pairingInfo;
  }

  isConnected(): boolean {
    return this.connected;
  }

  hasController(): boolean {
    return this.controllerConnected;
  }

  dispose(): void {
    const socket = this.socket;
    this.socket = null;
    this.connected = false;
    this.controllerConnected = false;
    this.clearInput();
    if (socket) {
      socket.onclose = null;
      socket.close();
    }
    this.notify();
  }

  private clearInput(): void {
    this.latestInput = null;
    this.inputAt = -Infinity;
    this.previousButtons = { shiftUp: false, shiftDown: false };
    this.pendingEdges.clear();
  }

  private notify(): void {
    for (const listener of this.listeners) listener();
  }
}

export const steeringRemote = new SteeringRemote();
