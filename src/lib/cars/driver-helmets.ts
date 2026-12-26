import { useSyncExternalStore } from "react";
import type { CarId } from "@/lib/cars/car-registry";

export interface DriverHelmetOption {
  id: string;
  name: string;
  modelUrl: string | null;
}

export const RB22_DRIVER_HELMETS: readonly DriverHelmetOption[] = [
  { id: "factory", name: "Factory helmet", modelUrl: null },
  {
    id: "max-japan-2023",
    name: "Max Verstappen · Japan",
    modelUrl: "/cars/hyper-rb22/helmets/max-verstappen-helmet.glb",
  },
];

const STORAGE_KEY = "cursorracing.driverHelmets";
const allowed = new Set(RB22_DRIVER_HELMETS.map((helmet) => helmet.id));
const listeners = new Set<() => void>();
let current: Record<string, string> | null = null;

function load(): Record<string, string> {
  try {
    const value = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? "{}") as unknown;
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(
      Object.entries(value).filter(([car, helmet]) => car === "hyper-rb22" && typeof helmet === "string" && allowed.has(helmet)),
    );
  } catch {
    return {};
  }
}

function all(): Record<string, string> {
  if (current === null) current = typeof window === "undefined" ? {} : load();
  return current;
}

export function driverHelmetIdFor(car: CarId): string {
  const id = all()[car];
  return car === "hyper-rb22" && id && allowed.has(id) ? id : "factory";
}

export function driverHelmetModelFor(car: CarId): string | null {
  return RB22_DRIVER_HELMETS.find((helmet) => helmet.id === driverHelmetIdFor(car))?.modelUrl ?? null;
}

export function setDriverHelmet(car: CarId, helmetId: string): void {
  if (car !== "hyper-rb22" || !allowed.has(helmetId) || driverHelmetIdFor(car) === helmetId) return;
  current = { ...all(), [car]: helmetId };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(current));
  } catch {
    // The selection remains active for this session when browser storage is unavailable.
  }
  listeners.forEach((listener) => listener());
}

export function subscribeDriverHelmets(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function useDriverHelmetId(car: CarId): string {
  return useSyncExternalStore(
    subscribeDriverHelmets,
    () => driverHelmetIdFor(car),
    () => "factory",
  );
}
