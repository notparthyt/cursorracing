"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "use-intl/react";
import { Button, Select, Segmented } from "@/components/ui";
import {
  fetchF1WatchDrivers,
  fetchF1WatchReplay,
  fetchF1WatchSessions,
  parseF1TelemetryCsv,
  type F1WatchDriver,
  type F1WatchCsvTrackInfo,
  type F1WatchReplay,
  type F1WatchReplayDriver,
  type F1WatchSample,
  type F1WatchSession,
} from "@/lib/f1-watch/replay-data";
import { parseF1WatchCircuit } from "@/lib/f1-watch/track-projection";
import { withBasePath } from "@/lib/base-path";
import { TRACKS } from "@/lib/track-registry";
import { WatchRaceScene } from "./WatchRaceScene";

type Source = "openf1" | "csv";
type Camera = "overview" | "follow" | "onboard";
type SessionFilter = "all" | "practice" | "qualifying" | "sprint" | "race";
type PlaybackRate = "1" | "5" | "15" | "30";

const SESSION_FILTERS: readonly SessionFilter[] = ["all", "practice", "qualifying", "sprint", "race"];
const PLAYBACK_RATES: readonly PlaybackRate[] = ["1", "5", "15", "30"];
const CAMERAS: readonly Camera[] = ["overview", "follow", "onboard"];
const MAX_IMPORT_BYTES = 100 * 1024 * 1024;
const DEFAULT_COLOURS = ["#e10600", "#00a19c", "#3671c6", "#ff8000", "#2293d1", "#b6babd", "#64c4ff", "#f91536"];
const REPLAY_CIRCUIT_IDS = new Set([
  "baku_f1_2022",
  "cota",
  "interlagos_f1_2023",
  "jeddah_f1_2024",
  "las_vegas",
  "lusail",
  "madrid_2026",
  "melbourne",
  "mexico_city",
  "monaco",
  "monaco_asw_2022",
  "monza_f1_2023",
  "sepang_chq_2026",
  "shanghai_blckbox_2021",
  "singapore_2020",
  "spa_fenryr_2025",
  "yas_marina_2021",
  "zandvoort_euroracers",
]);
const AVAILABLE_TRACKS = TRACKS.filter((track) => track.dataUrl && REPLAY_CIRCUIT_IDS.has(track.id))
  .sort((a, b) => a.name.localeCompare(b.name));
const DEFAULT_TRACK_ID =
  AVAILABLE_TRACKS.find((track) => track.id === "yas_marina_2021")?.id ?? AVAILABLE_TRACKS[0]?.id ?? "";

function guessTrackId(value: string): string | null {
  const normalized = value.toLowerCase().replace(/[^a-z\d]+/g, " ").trim();
  const aliases: ReadonlyArray<readonly [RegExp, string]> = [
    [/yas marina|abu dhabi/, "yas_marina_2021"],
    [/saudi arabian|jeddah/, "jeddah_f1_2024"],
    [/albert park|melbourne/, "melbourne"],
    [/monaco|monte carlo/, "monaco"],
    [/monza/, "monza_f1_2023"],
    [/interlagos|sao paulo/, "interlagos_f1_2023"],
  ];
  for (const [pattern, id] of aliases) {
    if (pattern.test(normalized) && AVAILABLE_TRACKS.some((track) => track.id === id)) return id;
  }
  const match = AVAILABLE_TRACKS.find((track) =>
    [track.name, track.city, track.id.replace(/[_-]/g, " ")].some((part) => {
      const key = part.toLowerCase().replace(/[^a-z\d]+/g, " ").trim();
      return key.length >= 4 && normalized.includes(key);
    })
  );
  return match?.id ?? null;
}

function cameraLabel(t: ReturnType<typeof useTranslations<"menu.watchRaces">>, camera: Camera): string {
  return t(`camera.${camera}`);
}

function formatClock(timeMs: number): string {
  const totalSeconds = Math.max(0, Math.floor(timeMs / 1000));
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = Math.floor((totalSeconds % 3600) / 60);
  const seconds = totalSeconds % 60;
  return hours > 0
    ? `${hours}:${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
    : `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}

function sampleAt(samples: readonly F1WatchSample[], timeMs: number): { sample: F1WatchSample; index: number; heading: number } {
  let low = 0;
  let high = samples.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (samples[middle].timeMs < timeMs) low = middle + 1;
    else high = middle;
  }
  const index = Math.max(0, low - 1);
  const current = samples[index];
  const next = samples[Math.min(samples.length - 1, index + 1)];
  const span = next.timeMs - current.timeMs;
  const blend = span > 0 ? Math.max(0, Math.min(1, (timeMs - current.timeMs) / span)) : 0;
  const interpolate = (a: number | undefined, b: number | undefined) =>
    a === undefined ? b : b === undefined ? a : a + (b - a) * blend;
  const drs = blend < 0.5 ? current.drs : next.drs;
  return {
    sample: {
      ...current,
      x: current.x + (next.x - current.x) * blend,
      y: current.y + (next.y - current.y) * blend,
      lapProgress: interpolate(current.lapProgress, next.lapProgress),
      speedKph: interpolate(current.speedKph, next.speedKph),
      throttle: interpolate(current.throttle, next.throttle),
      brake: interpolate(current.brake, next.brake),
      drs,
    },
    index,
    heading: Math.atan2(next.y - current.y, next.x - current.x),
  };
}

function isSessionType(session: F1WatchSession, filter: SessionFilter): boolean {
  if (filter === "all") return true;
  const type = session.type.toLowerCase();
  if (filter === "sprint") return type.includes("sprint");
  return type.includes(filter);
}

function sessionDate(date: string): string {
  const parsed = new Date(date);
  return Number.isNaN(parsed.getTime()) ? date : parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

async function loadCsvTrackInfo(trackId: string): Promise<F1WatchCsvTrackInfo> {
  const track = TRACKS.find((entry) => entry.id === trackId);
  if (!track?.dataUrl) throw new Error("The selected circuit has no track data in this build.");
  const response = await fetch(withBasePath(track.dataUrl));
  if (!response.ok) throw new Error(`Could not load ${track.name} track data (${response.status}).`);
  const circuit = parseF1WatchCircuit(await response.json());
  return { lengthM: circuit.lengthM, sectorFractions: circuit.sectorFractions };
}

export function WatchRacesPanel() {
  const t = useTranslations("menu.watchRaces");
  const currentYear = new Date().getUTCFullYear();
  const [source, setSource] = useState<Source>("openf1");
  const [trackId, setTrackId] = useState(DEFAULT_TRACK_ID);
  const [year, setYear] = useState(String(currentYear));
  const [sessionFilter, setSessionFilter] = useState<SessionFilter>("race");
  const [sessions, setSessions] = useState<F1WatchSession[]>([]);
  const [sessionKey, setSessionKey] = useState("");
  const [drivers, setDrivers] = useState<F1WatchDriver[]>([]);
  const [driverNumber, setDriverNumber] = useState("");
  const [replay, setReplay] = useState<F1WatchReplay | null>(null);
  const [replayDriverNumber, setReplayDriverNumber] = useState("");
  const [camera, setCamera] = useState<Camera>("overview");
  const [timeMs, setTimeMs] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [playbackRate, setPlaybackRate] = useState<PlaybackRate>("15");
  const [loadingSessions, setLoadingSessions] = useState(false);
  const [loadingDrivers, setLoadingDrivers] = useState(false);
  const [loadingReplay, setLoadingReplay] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [sessionRefresh, setSessionRefresh] = useState(0);
  const fileRef = useRef<HTMLInputElement | null>(null);
  const timeRef = useRef(timeMs);

  const sessionOptions = useMemo(
    () => sessions.filter((session) => isSessionType(session, sessionFilter)),
    [sessions, sessionFilter]
  );
  const selectedSession = sessionOptions.find((session) => String(session.sessionKey) === sessionKey);
  const selectedDriver = drivers.find((driver) => String(driver.number) === driverNumber);
  const replayDriver = replay?.drivers.find((driver) => String(driver.number) === replayDriverNumber);
  const replayDuration = replay?.drivers.reduce(
    (duration, driver) => Math.max(duration, driver.samples[driver.samples.length - 1]?.timeMs ?? 0),
    0
  ) ?? 0;
  const currentSample = replayDriver?.samples.length &&
    timeMs >= replayDriver.samples[0].timeMs &&
    timeMs <= replayDriver.samples[replayDriver.samples.length - 1].timeMs
    ? sampleAt(replayDriver.samples, timeMs).sample
    : null;

  useEffect(() => {
    const controller = new AbortController();
    setLoadingSessions(true);
    setError(null);
    setSessions([]);
    setSessionKey("");
    setDrivers([]);
    setDriverNumber("");
    setReplay(null);
    setReplayDriverNumber("");
    setPlaying(false);
    void fetchF1WatchSessions(Number(year), controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setSessions(loaded);
        const preferred = [...loaded].reverse().find((session) => session.type.toLowerCase().includes("race")) ?? loaded[loaded.length - 1];
        setSessionKey(preferred ? String(preferred.sessionKey) : "");
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingSessions(false);
      });
    return () => controller.abort();
  }, [year, sessionRefresh]);

  useEffect(() => {
    if (!selectedSession || source !== "openf1") {
      setDrivers([]);
      setDriverNumber("");
      return;
    }
    const controller = new AbortController();
    setLoadingDrivers(true);
    setError(null);
    setDrivers([]);
    setDriverNumber("");
    setReplay(null);
    setReplayDriverNumber("");
    void fetchF1WatchDrivers(selectedSession.sessionKey, controller.signal)
      .then((loaded) => {
        if (controller.signal.aborted) return;
        setDrivers(loaded);
        setDriverNumber(loaded[0] ? String(loaded[0].number) : "");
      })
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) setError(reason instanceof Error ? reason.message : String(reason));
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoadingDrivers(false);
      });
    return () => controller.abort();
  }, [selectedSession?.sessionKey, source]);

  useEffect(() => {
    timeRef.current = timeMs;
  }, [timeMs]);

  useEffect(() => {
    if (!playing || !replayDriver || replayDuration <= 0) return;
    let previous = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const next = Math.min(replayDuration, timeRef.current + (now - previous) * Number(playbackRate));
      previous = now;
      timeRef.current = next;
      setTimeMs(next);
      if (next >= replayDuration) {
        setPlaying(false);
        return;
      }
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [playing, playbackRate, replayDriver, replayDuration]);

  const loadReplay = async () => {
    if (!selectedSession || !selectedDriver) return;
    setError(null);
    setLoadingReplay(true);
    setPlaying(false);
    try {
      const loaded = await fetchF1WatchReplay(selectedSession, selectedDriver);
      setReplay(loaded);
      setReplayDriverNumber(String(loaded.drivers[0].number));
      timeRef.current = 0;
      setTimeMs(0);
      setCamera("overview");
      setPlaying(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setLoadingReplay(false);
    }
  };

  const importCsv = async (file: File | undefined) => {
    if (!file) return;
    const matchedTrack = guessTrackId(file.name);
    const importTrackId = matchedTrack ?? trackId;
    if (matchedTrack) setTrackId(matchedTrack);
    setError(null);
    setPlaying(false);
    if (file.size > MAX_IMPORT_BYTES) {
      setError(t("importTooLarge"));
      if (fileRef.current) fileRef.current.value = "";
      return;
    }
    try {
      const [csv, trackInfo] = await Promise.all([file.text(), loadCsvTrackInfo(importTrackId)]);
      const loaded = parseF1TelemetryCsv(csv, file.name, trackInfo);
      setReplay(loaded);
      setReplayDriverNumber(String(loaded.drivers[0].number));
      timeRef.current = 0;
      setTimeMs(0);
      setCamera("overview");
      setPlaying(true);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const chooseReplayDriver = (number: string) => {
    setReplayDriverNumber(number);
    timeRef.current = 0;
    setTimeMs(0);
    setPlaying(false);
  };

  const sourceOptions = [
    { id: "openf1" as const, label: t("openF1") },
    { id: "csv" as const, label: t("importTab") },
  ];
  const years = Array.from({ length: Math.max(1, currentYear - 2022) }, (_unused, index) => currentYear - index);
  const yearOptions = years.map((value) => ({ id: String(value), label: String(value) }));
  const filterOptions = SESSION_FILTERS.map((filter) => ({ id: filter, label: t(`filters.${filter}`) }));
  const sessionOptionsForSelect = sessionOptions.map((session) => ({
    id: String(session.sessionKey),
    label: `${sessionDate(session.dateStart)} · ${session.country ? `${session.country} · ` : ""}${session.circuit} · ${session.name}`,
  }));
  const driverOptions = drivers.map((driver) => ({
    id: String(driver.number),
    label: `#${driver.number} · ${driver.name} · ${driver.team}`,
  }));
  const replayDriverOptions = replay?.drivers.map((driver) => ({
    id: String(driver.number),
    label: `#${driver.number} · ${driver.name} · ${driver.team}`,
  })) ?? [];
  const trackOptions = AVAILABLE_TRACKS.map((track) => ({
    id: track.id,
    label: `${track.name} · ${track.layout}`,
  }));

  useEffect(() => {
    if (source !== "openf1" || !selectedSession) return;
    const matched = guessTrackId(`${selectedSession.circuit} ${selectedSession.country}`);
    if (matched) setTrackId(matched);
  }, [source, selectedSession?.sessionKey, selectedSession?.circuit, selectedSession?.country]);

  return (
    <div className="flex flex-col gap-5">
      <div className="rounded-lc-card border border-white/8 bg-lc-void/55 p-4">
        <p className="m-0 text-sm leading-relaxed text-lc-fog">{t("disclaimer")}</p>
        <div className="mt-3 flex flex-wrap gap-x-4 gap-y-2 text-sm">
          <a className="text-lc-volt underline decoration-lc-volt/40 underline-offset-4 hover:decoration-lc-volt" href="https://openf1.org/docs/" target="_blank" rel="noreferrer">
            {t("openF1Source")}
          </a>
          <a className="text-lc-volt underline decoration-lc-volt/40 underline-offset-4 hover:decoration-lc-volt" href="https://tracinginsights.com/analysis/download-raw-data/" target="_blank" rel="noreferrer">
            {t("csvSource")}
          </a>
        </div>
      </div>

      <Segmented<Source> aria-label={t("sourceLabel")} options={sourceOptions} value={source} onChange={(value) => { setSource(value); setError(null); }} fill />

      {source === "openf1" ? (
        <div className="flex flex-col gap-4 rounded-lc-card border border-white/8 bg-white/3 p-4">
          <p className="m-0 text-sm text-lc-slate">{t("openF1Description")}</p>
          <div className="grid gap-4 sm:grid-cols-2">
            <label className="flex flex-col gap-2 text-sm font-semibold text-lc-fog">
              {t("year")}
              <Select aria-label={t("year")} options={yearOptions} value={year} onChange={setYear} />
            </label>
            <label className="flex flex-col gap-2 text-sm font-semibold text-lc-fog">
              {t("sessionType")}
              <Select
                aria-label={t("sessionType")}
                options={filterOptions}
                value={sessionFilter}
                onChange={(value) => {
                  setSessionFilter(value);
                  const preferred = [...sessions].reverse().find((session) => isSessionType(session, value));
                  setSessionKey(preferred ? String(preferred.sessionKey) : "");
                }}
              />
            </label>
            <label className="flex flex-col gap-2 text-sm font-semibold text-lc-fog sm:col-span-2">
              {t("eventSession")}
              <Select
                aria-label={t("eventSession")}
                options={sessionOptionsForSelect.length ? sessionOptionsForSelect : [{ id: "", label: loadingSessions ? t("loading") : t("noSessions") }]}
                value={sessionKey}
                onChange={setSessionKey}
              />
            </label>
            <label className="flex flex-col gap-2 text-sm font-semibold text-lc-fog sm:col-span-2">
              {t("circuit")}
              <Select
                aria-label={t("circuit")}
                options={trackOptions}
                value={trackId}
                onChange={setTrackId}
              />
            </label>
            <label className="flex flex-col gap-2 text-sm font-semibold text-lc-fog sm:col-span-2">
              {t("driver")}
              <Select
                aria-label={t("driver")}
                options={driverOptions.length ? driverOptions : [{ id: "", label: loadingDrivers ? t("loading") : t("chooseSessionFirst") }]}
                value={driverNumber}
                onChange={setDriverNumber}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center gap-3">
            <Button variant="primary" disabled={!selectedSession || !selectedDriver || loadingReplay} onClick={() => void loadReplay()}>
              {loadingReplay ? t("loadingReplay") : t("loadReplay")}
            </Button>
            <Button variant="ghost" disabled={loadingSessions} onClick={() => setSessionRefresh((value) => value + 1)}>
              {t("refresh")}
            </Button>
            {loadingSessions ? <span className="text-sm text-lc-slate">{t("loadingSessions")}</span> : null}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3 rounded-lc-card border border-white/8 bg-white/3 p-4">
          <p className="m-0 text-sm leading-relaxed text-lc-fog">{t("importDescription")}</p>
          <p className="m-0 text-xs leading-relaxed text-lc-slate">{t("importFormat")}</p>
          <label className="flex flex-col gap-2 text-sm font-semibold text-lc-fog">
            {t("circuit")}
            <Select
              aria-label={t("circuit")}
              options={trackOptions}
              value={trackId}
              onChange={setTrackId}
            />
          </label>
          <div>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="sr-only"
              aria-label={t("importCsv")}
              onChange={(event) => void importCsv(event.currentTarget.files?.[0])}
            />
            <Button variant="primary" onClick={() => fileRef.current?.click()}>{t("importCsv")}</Button>
          </div>
        </div>
      )}

      {error ? (
        <div role="alert" className="rounded-lc-card border border-red-400/25 bg-red-950/25 p-3 text-sm text-red-200">
          {error}
        </div>
      ) : null}

      {replay && replayDriver ? (
        <section className="flex flex-col gap-4 rounded-lc-card border border-white/10 bg-[#0b1016]/90 p-3 sm:p-5" aria-label={replay.label}>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <h3 className="m-0 truncate text-lg font-semibold text-lc-chalk">{replay.label}</h3>
              <p className="m-0 mt-1 text-sm text-lc-slate">
                {replay.motion === "sector-reconstruction"
                  ? t("reconstructedAttribution")
                  : replay.source === "openf1" ? t("openF1Attribution") : t("csvAttribution")}
                {" · "}{t("carsInReplay", { count: replay.drivers.length })}
              </p>
            </div>
            {replayDriverOptions.length > 1 ? (
              <label className="flex min-w-56 flex-col gap-1 text-xs text-lc-slate">
                {t("cameraFocus")}
                <Select aria-label={t("cameraFocus")} options={replayDriverOptions} value={replayDriverNumber} onChange={chooseReplayDriver} />
              </label>
            ) : null}
          </div>

          <div className="relative overflow-hidden rounded-lc-card border border-white/8">
            <WatchRaceScene
              drivers={replay.drivers}
              trackId={trackId}
              focusedDriver={replayDriver}
              timeMs={timeMs}
              camera={camera}
              motion={replay.motion}
              playing={playing}
              loadingLabel={t("loading3d")}
              rendererErrorLabel={t("rendererError")}
            />
            <div className="absolute left-3 top-3 rounded-full border border-white/10 bg-black/65 px-3 py-1.5 text-xs font-semibold text-white">
              #{replayDriver.number} · {replayDriver.name}
            </div>
            <div className="absolute bottom-3 left-3 rounded-full border border-white/10 bg-black/65 px-3 py-1.5 text-xs tabular-nums text-white">
              {currentSample?.speedKph !== undefined ? `${Math.round(currentSample.speedKph)} km/h` : t("speedUnavailable")}
              {currentSample?.gear !== undefined ? ` · G${currentSample.gear}` : ""}
              {currentSample?.throttle !== undefined ? ` · ${Math.round(currentSample.throttle)}% ${t("throttle")}` : ""}
              {currentSample?.drs !== undefined && currentSample.drs >= 10 ? " · DRS" : ""}
            </div>
            <div className="absolute bottom-3 right-3 rounded-full border border-white/10 bg-black/65 px-3 py-1.5 text-xs text-lc-fog">
              {cameraLabel(t, camera)}
            </div>
          </div>

          {replay.motion === "sector-reconstruction" ? (
            <p className="m-0 text-xs leading-relaxed text-amber-200/80">{t("reconstructedNotice")}</p>
          ) : null}

          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <label className="flex flex-col gap-2 text-xs text-lc-slate">
              <span className="flex justify-between gap-3">
                <span>{t("timeline")}</span>
                <span className="tabular-nums text-lc-fog">{formatClock(timeMs)} / {formatClock(replayDuration)}</span>
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(1, replayDuration)}
                step={250}
                value={Math.min(timeMs, replayDuration)}
                aria-label={t("timeline")}
                className="w-full accent-[#c5f467]"
                onChange={(event) => {
                  const next = Number(event.currentTarget.value);
                  setPlaying(false);
                  timeRef.current = next;
                  setTimeMs(next);
                }}
                onPointerDown={() => setPlaying(false)}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="secondary" size="sm" onClick={() => {
                if (playing) {
                  setPlaying(false);
                } else {
                  if (timeMs >= replayDuration) {
                    timeRef.current = 0;
                    setTimeMs(0);
                  }
                  setPlaying(true);
                }
              }}>
                {playing ? t("pause") : t("play")}
              </Button>
              <Button variant="ghost" size="sm" onClick={() => {
                timeRef.current = 0;
                setTimeMs(0);
                setPlaying(false);
              }}>
                {t("restart")}
              </Button>
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-lc-slate">{t("cameraLabel")}</span>
              <Segmented<Camera>
                aria-label={t("cameraLabel")}
                options={CAMERAS.map((value) => ({ id: value, label: cameraLabel(t, value) }))}
                value={camera}
                onChange={setCamera}
                fill
                size="sm"
              />
            </div>
            <div className="flex flex-col gap-2">
              <span className="text-xs font-semibold uppercase tracking-wide text-lc-slate">{t("playbackSpeed")}</span>
              <Segmented<PlaybackRate>
                aria-label={t("playbackSpeed")}
                options={PLAYBACK_RATES.map((value) => ({ id: value, label: `${value}×` }))}
                value={playbackRate}
                onChange={setPlaybackRate}
                fill
                size="sm"
              />
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}
