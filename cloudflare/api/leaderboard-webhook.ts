import { isVehicleModelId } from "../../src/types/f1";
import { vehicleClassOf } from "../../src/lib/cars/vehicle-class";

export interface LeaderboardLapPost {
  driverName: unknown;
  sessionType: unknown;
  achievement?: unknown;
  lapTimeMs: unknown;
  laps: unknown;
  vehicle: unknown;
}

const cleanField = (value: unknown, max: number): string | null => {
  if (typeof value !== "string") return null;
  const clean = value.replace(/[\u0000-\u001f\u007f|]/g, " ").replace(/@/g, "@\u200b").replace(/\s+/g, " ").trim();
  return clean && clean.length <= max ? clean : null;
};

const formatLapTime = (timeMs: number): string => {
  const minutes = Math.floor(timeMs / 60_000);
  const seconds = ((timeMs % 60_000) / 1000).toFixed(3).padStart(6, "0");
  return `${minutes}:${seconds}`;
};

/** Posts a board-accepted lap; the webhook URL is read only from the Worker secret store. */
export async function postLeaderboardRecord(webhook: string, record: LeaderboardLapPost): Promise<void> {
  const endpoint = new URL(webhook);
  if (
    endpoint.protocol !== "https:" ||
    endpoint.hostname !== "discord.com" ||
    !/^\/api\/webhooks\/\d+\/[A-Za-z0-9._-]+$/.test(endpoint.pathname) ||
    endpoint.search ||
    endpoint.hash
  ) {
    throw new Error("Discord webhook URL is invalid");
  }

  const driverName = cleanField(record.driverName, 64);
  const sessionType = record.sessionType;
  const achievement = record.achievement ?? "Fastest Lap";
  const timeMs = record.lapTimeMs;
  const laps = record.laps;
  const vehicle = record.vehicle;
  if (!driverName) throw new Error("Driver name is invalid");
  if (sessionType !== "Practice" && sessionType !== "RaceAI" && sessionType !== "Multiplayer") throw new Error("Session type is invalid");
  if (achievement !== "Fastest Lap" && achievement !== "Most Overtake" && achievement !== "P11toP1") throw new Error("Achievement is invalid");
  if (typeof timeMs !== "number" || !Number.isInteger(timeMs) || timeMs < 1 || timeMs > 3_600_000) throw new Error("Lap time is invalid");
  if (typeof laps !== "number" || !Number.isInteger(laps) || laps < 1 || laps > 1000) throw new Error("Lap count is invalid");
  if (!isVehicleModelId(vehicle)) throw new Error("Vehicle is invalid");

  const vehicleClass = vehicleClassOf(vehicle);
  const category = vehicleClass === "f1" ? "F1" : vehicleClass === "gt3" ? "GT3" : "Road";
  const content = [driverName, sessionType, achievement, formatLapTime(timeMs), String(laps), category, new Date().toISOString()].join(" | ");
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5_000);
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ content, allowed_mentions: { parse: [] } }),
      redirect: "error",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Discord responded with HTTP ${response.status}`);
  } finally {
    clearTimeout(timeout);
  }
}
