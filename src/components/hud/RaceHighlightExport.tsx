"use client";

import React, { useEffect, useRef, useState } from "react";
import type { FFmpeg } from "@ffmpeg/ffmpeg";
import { withBasePath } from "@/lib/base-path";
import {
  MAX_HIGHLIGHT_EXPORT_SECONDS,
  MIN_HIGHLIGHT_EXPORT_SECONDS,
  replayHighlightExportPlan,
  type ReplayHighlight,
  type ReplayHighlightClip,
  type ReplayLapMarker,
} from "@/lib/sim/replay-buffer";
import type { ReplayFrame } from "@/lib/sim/lap-types";
import type { CameraMode } from "@/types/f1";
import type { ReplayAudioSource, ReplayCarOption } from "@/lib/drive-session";
import { Button } from "@/components/ui/Button";
import { Icon } from "@/components/ui/icons/Icon";

declare global {
  interface Window {
    FFmpegWASM?: { FFmpeg: new () => FFmpeg };
  }
}

const EXPORT_CAMERAS: readonly CameraMode[] = ["tv_side", "tv_pod", "cockpit", "chase", "chase_far", "helicopter", "dash", "nose"];
const FFMPEG_SCRIPT_URL = withBasePath("/vendor/ffmpeg/ffmpeg.js");
const FFMPEG_CORE_BASE_URL = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.9/dist/umd";
let ffmpegLoad: Promise<FFmpeg> | null = null;

interface ExportAudio {
  stream: MediaStream | null;
  dispose: () => void;
}

interface ActiveExport {
  active: boolean;
  armed: boolean;
  failed: boolean;
  cancelled: boolean;
  restored: boolean;
  clips: ReplayHighlightClip[];
  index: number;
  recorder: MediaRecorder;
  stream: MediaStream;
  audio: ExportAudio;
  source: HTMLCanvasElement;
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D;
  previous: HTMLCanvasElement;
  transitionAt: number | null;
  chunks: Blob[];
  frame: number;
  saved: { timeS: number; speed: number; playing: boolean; focusId: string; cameraMode: CameraMode };
};

interface Props {
  trackId: string;
  trackName: string;
  timeS: number;
  startS: number;
  endS: number;
  raceStartS: number | null;
  playing: boolean;
  speed: number;
  focusedCarId: string;
  cameraMode: CameraMode;
  cars: readonly ReplayCarOption[];
  lapMarkers: readonly ReplayLapMarker[];
  highlights: readonly ReplayHighlight[];
  getReplayFrameAt: (timeS: number) => ReplayFrame | null;
  getAudioSources: () => readonly ReplayAudioSource[];
  onSeek: (timeS: number) => void;
  onSpeed: (speed: number) => void;
  onTogglePlay: () => void;
  onFocusCar: (id: string) => void;
  onSelectCamera: (mode: CameraMode) => void;
}

function slug(value: string): string {
  return value.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

function replayOrder(frame: ReplayFrame | null, cars: readonly ReplayCarOption[]): ReplayCarOption[] {
  if (!frame) return [];
  const options = new Map(cars.map((car) => [car.id, car]));
  const progress = (car: ReplayFrame["cars"][number]) =>
    Number.isFinite(car.distM) ? car.distM! : Number.isFinite(car.s) ? (car.lap ?? 0) * 100_000 + car.s! : Number.NEGATIVE_INFINITY;
  return [...frame.cars]
    .sort((a, b) => progress(b) - progress(a))
    .map((car) => options.get(car.id) ?? { id: car.id, label: car.id.slice(0, 3).toUpperCase(), color: "#ffffff", isPlayer: car.id === "player" });
}

function drawLeaderboard(
  context: CanvasRenderingContext2D,
  canvas: HTMLCanvasElement,
  frame: ReplayFrame | null,
  cars: readonly ReplayCarOption[]
): void {
  const order = replayOrder(frame, cars).slice(0, 22);
  if (!order.length) return;
  const scale = canvas.width / 1920;
  const left = Math.round(28 * scale);
  const top = Math.round(28 * scale);
  const width = Math.min(canvas.width - left * 2, Math.round(320 * scale));
  const header = Math.round(50 * scale);
  const row = Math.round(27 * scale);
  context.fillStyle = "rgba(6, 9, 14, 0.9)";
  context.fillRect(left, top, width, header + order.length * row + Math.round(8 * scale));
  context.fillStyle = "#f4f6f8";
  context.font = `800 ${Math.round(20 * scale)}px system-ui, sans-serif`;
  context.textBaseline = "middle";
  context.fillText("CR  RACE", left + Math.round(14 * scale), top + Math.round(18 * scale));
  context.textAlign = "right";
  context.fillStyle = "#dfff00";
  context.font = `700 ${Math.round(16 * scale)}px system-ui, sans-serif`;
  const lap = frame?.cars.find((car) => car.id === "player")?.lap;
  context.fillText(lap ? `LAP ${lap}` : "LIVE", left + width - Math.round(14 * scale), top + Math.round(18 * scale));
  context.textAlign = "left";
  context.fillStyle = "rgba(255,255,255,0.12)";
  context.fillRect(left, top + header, width, Math.max(1, Math.round(scale)));
  order.forEach((car, index) => {
    const rowTop = top + header + index * row;
    if (car.isPlayer) {
      context.fillStyle = "rgba(223, 255, 0, 0.18)";
      context.fillRect(left, rowTop, width, row);
    }
    context.fillStyle = car.color;
    context.fillRect(left, rowTop, Math.max(3, Math.round(4 * scale)), row);
    context.fillStyle = index < 3 ? ["#f4d45c", "#d7e0e7", "#d68f62"][index] : "#c8d0d8";
    context.font = `700 ${Math.round(14 * scale)}px system-ui, sans-serif`;
    context.fillText(`P${index + 1}`, left + Math.round(12 * scale), rowTop + row / 2);
    context.fillStyle = "#ffffff";
    context.font = `${car.isPlayer ? "800" : "600"} ${Math.round(14 * scale)}px system-ui, sans-serif`;
    context.fillText(car.label, left + Math.round(66 * scale), rowTop + row / 2);
  });
  const playerPosition = order.findIndex((car) => car.id === "player");
  const badgeWidth = Math.round(116 * scale);
  const badgeHeight = Math.round(58 * scale);
  const badgeLeft = canvas.width - badgeWidth - Math.round(28 * scale);
  context.fillStyle = "rgba(6, 9, 14, 0.9)";
  context.fillRect(badgeLeft, top, badgeWidth, badgeHeight);
  context.strokeStyle = "#dfff00";
  context.lineWidth = Math.max(2, Math.round(3 * scale));
  context.strokeRect(badgeLeft, top, badgeWidth, badgeHeight);
  context.fillStyle = "#dfff00";
  context.font = `900 ${Math.round(34 * scale)}px system-ui, sans-serif`;
  context.textAlign = "center";
  context.fillText(playerPosition >= 0 ? `P${playerPosition + 1}` : "P--", badgeLeft + badgeWidth / 2, top + badgeHeight / 2);
  context.textAlign = "left";
  context.textBaseline = "alphabetic";
}

async function createAudioCapture(sources: readonly ReplayAudioSource[]): Promise<ExportAudio> {
  const usable = sources.filter((source) => source.context.state !== "closed");
  if (usable.length === 0) return { stream: null, dispose: () => {} };
  await Promise.all(usable.map((source) => source.context.resume()));
  if (usable.length === 1) {
    const source = usable[0];
    const destination = source.context.createMediaStreamDestination();
    source.output.connect(destination);
    return {
      stream: destination.stream,
      dispose: () => {
        source.output.disconnect(destination);
        for (const track of destination.stream.getTracks()) track.stop();
      },
    };
  }
  const mixer = new AudioContext();
  const destination = mixer.createMediaStreamDestination();
  const routes: { output: AudioNode; tap: MediaStreamAudioDestinationNode; input: MediaStreamAudioSourceNode }[] = [];
  try {
    for (const source of usable) {
      const tap = source.context.createMediaStreamDestination();
      source.output.connect(tap);
      const input = mixer.createMediaStreamSource(tap.stream);
      routes.push({ output: source.output, tap, input });
      input.connect(destination);
    }
    await mixer.resume();
  } catch (error) {
    for (const route of routes) {
      route.output.disconnect(route.tap);
      route.input.disconnect();
      route.tap.stream.getTracks().forEach((track) => track.stop());
    }
    destination.stream.getTracks().forEach((track) => track.stop());
    await mixer.close();
    throw error;
  }
  let disposed = false;
  return {
    stream: destination.stream,
    dispose: () => {
      if (disposed) return;
      disposed = true;
      for (const route of routes) {
        route.output.disconnect(route.tap);
        route.input.disconnect();
        route.tap.stream.getTracks().forEach((track) => track.stop());
      }
      destination.stream.getTracks().forEach((track) => track.stop());
      void mixer.close();
    },
  };
}

async function loadMp4Encoder(): Promise<FFmpeg> {
  if (!ffmpegLoad) {
    ffmpegLoad = (async () => {
      if (!window.FFmpegWASM?.FFmpeg) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement("script");
          script.src = FFMPEG_SCRIPT_URL;
          script.async = true;
          script.onload = () => resolve();
          script.onerror = () => reject(new Error("Could not load the MP4 encoder library."));
          document.head.append(script);
        });
      }
      const Constructor = window.FFmpegWASM?.FFmpeg;
      if (!Constructor) throw new Error("The MP4 encoder library did not initialize.");
      const encoder = new Constructor();
      const [core, wasm] = await Promise.all([
        fetch(`${FFMPEG_CORE_BASE_URL}/ffmpeg-core.js`),
        fetch(`${FFMPEG_CORE_BASE_URL}/ffmpeg-core.wasm`),
      ]);
      if (!core.ok || !wasm.ok) throw new Error("Could not download the MP4 encoder.");
      const coreURL = URL.createObjectURL(await core.blob());
      const wasmURL = URL.createObjectURL(await wasm.blob());
      try {
        await encoder.load({ coreURL, wasmURL });
      } finally {
        URL.revokeObjectURL(coreURL);
        URL.revokeObjectURL(wasmURL);
      }
      return encoder;
    })().catch((error: unknown) => {
      ffmpegLoad = null;
      throw error;
    });
  }
  return ffmpegLoad;
}

async function transcodeToMp4(webm: Blob, onProgress: (progress: number) => void): Promise<Blob> {
  const encoder = await loadMp4Encoder();
  const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  const input = `highlight-${id}.webm`;
  const output = `highlight-${id}.mp4`;
  const progress = ({ progress: value }: { progress: number }) => onProgress(value);
  encoder.on("progress", progress);
  let wroteInput = false;
  try {
    await encoder.writeFile(input, new Uint8Array(await webm.arrayBuffer()));
    wroteInput = true;
    const result = await encoder.exec(["-i", input, "-map", "0:v:0", "-map", "0:a:0?", "-c:v", "libx264", "-preset", "slow", "-crf", "16", "-pix_fmt", "yuv420p", "-c:a", "aac", "-b:a", "192k", "-movflags", "+faststart", output]);
    if (result !== 0) throw new Error(`The MP4 encoder exited with code ${result}.`);
    const data = await encoder.readFile(output);
    if (typeof data === "string") throw new Error("The MP4 encoder returned an invalid video file.");
    const buffer = data.buffer instanceof ArrayBuffer
      ? data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength)
      : (() => {
          const copy = new Uint8Array(data.byteLength);
          copy.set(data);
          return copy.buffer;
        })();
    return new Blob([buffer], { type: "video/mp4" });
  } finally {
    encoder.off("progress", progress);
    try {
      await encoder.deleteFile(output);
    } catch (error) {
      if (!(error instanceof Error) || !/enoent|not found|no such file/i.test(error.message)) throw error;
    }
    if (wroteInput) await encoder.deleteFile(input);
  }
}

function cameraFor(clip: ReplayHighlight, index: number): CameraMode {
  if (clip.kind === "best-lap") return "cockpit";
  if (clip.kind === "incident") return index % 2 === 0 ? "tv_side" : "chase";
  if (clip.kind === "race-finish") return "tv_side";
  return EXPORT_CAMERAS[index % EXPORT_CAMERAS.length];
}

export function RaceHighlightExport(props: Props) {
  const [exporting, setExporting] = useState(false);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const activeRef = useRef<ActiveExport | null>(null);
  const latest = useRef(props);
  latest.current = props;

  const restore = (active: ActiveExport) => {
    if (active.restored || active.cancelled) return;
    active.restored = true;
    const saved = active.saved;
    const current = latest.current;
    current.onSeek(saved.timeS);
    current.onFocusCar(saved.focusId);
    current.onSelectCamera(saved.cameraMode);
    current.onSpeed(saved.speed);
    window.setTimeout(() => {
      if (latest.current.playing !== saved.playing) latest.current.onTogglePlay();
    }, 100);
  };

  const stop = () => {
    const active = activeRef.current;
    if (!active || !active.active) return;
    active.active = false;
    if (latest.current.playing) latest.current.onTogglePlay();
    if (active.recorder.state !== "inactive") active.recorder.stop();
  };

  useEffect(() => {
    const active = activeRef.current;
    if (!active?.active || !active.armed) return;
    const clip = active.clips[active.index];
    if (!clip || props.timeS < clip.endS - 0.05) return;
    if (active.index + 1 >= active.clips.length) {
      stop();
      return;
    }
    const transition = active.previous.getContext("2d");
    if (transition) {
      transition.drawImage(active.source, 0, 0, active.previous.width, active.previous.height);
      active.transitionAt = performance.now();
    }
    active.index++;
    const next = active.clips[active.index];
    latest.current.onSeek(next.startS);
    latest.current.onFocusCar(next.highlight.focusCarId);
    latest.current.onSelectCamera(cameraFor(next.highlight, active.index));
    latest.current.onSpeed(1);
  }, [props.timeS, exporting]);

  useEffect(() => () => {
    const active = activeRef.current;
    if (!active) return;
    active.active = false;
    active.cancelled = true;
    cancelAnimationFrame(active.frame);
    active.stream.getTracks().forEach((track) => track.stop());
    active.audio.dispose();
    if (active.recorder.state !== "inactive") active.recorder.stop();
  }, []);

  const begin = async () => {
    setError("");
    setStatus("");
    const source = document.querySelector<HTMLCanvasElement>("canvas[data-replay-capture='true']");
    if (!source || typeof source.captureStream !== "function" || typeof MediaRecorder === "undefined") {
      setError("This browser does not support canvas video export.");
      return;
    }
    if (source.width < 2 || source.height < 2) {
      setError("The replay canvas is not ready for video export.");
      return;
    }
    const mimeType = ["video/mp4", "video/mp4;codecs=avc1.42E01E", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"]
      .find((type) => MediaRecorder.isTypeSupported(type));
    if (!mimeType) {
      setError("No supported video encoder is available in this browser.");
      return;
    }
    const firstLapEnd = props.lapMarkers.find((marker) => marker.timeS > (props.raceStartS ?? props.startS) + 1 && marker.lap >= 2)?.timeS;
    const clips = replayHighlightExportPlan(
      props.highlights,
      props.startS,
      props.endS,
      props.raceStartS ?? props.startS,
      firstLapEnd
    );
    if (!clips) {
      const available = props.endS - (props.raceStartS ?? props.startS);
      setError(available < MIN_HIGHLIGHT_EXPORT_SECONDS
        ? `Record at least ${Math.floor(MIN_HIGHLIGHT_EXPORT_SECONDS / 60)} minutes of race time before exporting.`
        : `The featured events exceed the ${MAX_HIGHLIGHT_EXPORT_SECONDS / 60}-minute export limit.`);
      return;
    }
    const width = Math.min(1920, source.width - (source.width % 2));
    const height = Math.max(2, Math.round((source.height * width / source.width) / 2) * 2);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext("2d");
    if (!context || typeof canvas.captureStream !== "function") {
      setError("Could not create the highlight export canvas.");
      return;
    }
    const previous = document.createElement("canvas");
    previous.width = width;
    previous.height = height;
    let audio: ExportAudio = { stream: null, dispose: () => {} };
    let stream: MediaStream | null = null;
    try {
      audio = await createAudioCapture(props.getAudioSources());
      const videoStream = canvas.captureStream(30);
      stream = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...(audio.stream?.getAudioTracks() ?? []),
      ]);
      const recorder = new MediaRecorder(stream, { mimeType, videoBitsPerSecond: Math.min(12_000_000, Math.max(8_000_000, Math.round(width * height * 30 * 0.1))) });
      const active: ActiveExport = {
        active: true,
        armed: false,
        failed: false,
        cancelled: false,
        restored: false,
        clips,
        index: 0,
        recorder,
        stream,
        audio,
        source,
        canvas,
        context,
        previous,
        transitionAt: null,
        chunks: [],
        frame: 0,
        saved: {
          timeS: props.timeS,
          speed: props.speed,
          playing: props.playing,
          focusId: props.focusedCarId,
          cameraMode: props.cameraMode,
        },
      };
      activeRef.current = active;
      const draw = () => {
        if (!active.active) return;
        context.drawImage(source, 0, 0, width, height);
        if (active.transitionAt !== null) {
          const progress = (performance.now() - active.transitionAt) / 650;
          if (progress >= 1) active.transitionAt = null;
          else {
            context.globalAlpha = 1 - Math.max(0, progress);
            context.drawImage(previous, 0, 0, width, height);
            context.globalAlpha = 1;
          }
        }
        drawLeaderboard(context, canvas, latest.current.getReplayFrameAt(latest.current.timeS), latest.current.cars);
        active.frame = requestAnimationFrame(draw);
      };
      draw();
      recorder.ondataavailable = (event) => {
        if (event.data.size) active.chunks.push(event.data);
      };
      recorder.onerror = () => {
        active.active = false;
        active.failed = true;
        setError("Video export stopped because the browser encoder failed.");
        if (recorder.state !== "inactive") recorder.stop();
      };
      recorder.onstop = async () => {
        cancelAnimationFrame(active.frame);
        active.stream.getTracks().forEach((track) => track.stop());
        active.audio.dispose();
        restore(active);
        if (!active.failed && active.chunks.length) {
          try {
            const recording = new Blob(active.chunks, { type: recorder.mimeType || mimeType });
            let video = recording;
            let extension = mimeType.startsWith("video/mp4") ? "mp4" : "webm";
            if (extension === "webm") {
              setStatus("Converting highlights to MP4...");
              video = await transcodeToMp4(recording, (progress) => setStatus(`Converting highlights to MP4: ${Math.round(progress * 100)}%`));
              extension = "mp4";
            }
            const id = slug(props.trackId) || slug(props.trackName) || "track";
            const fileName = `cursorracing-highlights-${id}-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "")}.${extension}`;
            const url = URL.createObjectURL(video);
            const link = document.createElement("a");
            link.href = url;
            link.download = fileName;
            link.click();
            window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
            setStatus("Highlights exported.");
          } catch (exportError) {
            setError(exportError instanceof Error ? `Highlight export failed: ${exportError.message}` : "Highlight export failed.");
          }
        } else if (!active.failed && !active.cancelled) {
          setError("The browser produced an empty video file.");
        }
        activeRef.current = null;
        setExporting(false);
      };
      recorder.start(1000);
      setExporting(true);
      setStatus(`Recording ${Math.round(clips.reduce((sum, clip) => sum + clip.endS - clip.startS, 0) / 60)} minutes of race highlights...`);
      props.onSeek(clips[0].startS);
      props.onFocusCar(clips[0].highlight.focusCarId);
      props.onSelectCamera(cameraFor(clips[0].highlight, 0));
      props.onSpeed(1);
      if (!props.playing) props.onTogglePlay();
      window.setTimeout(() => {
        if (activeRef.current === active) active.armed = true;
      }, 350);
    } catch (startError) {
      activeRef.current = null;
      stream?.getTracks().forEach((track) => track.stop());
      audio.dispose();
      setError(startError instanceof Error ? `Highlight export failed: ${startError.message}` : "Could not start highlight export.");
      setExporting(false);
    }
  };

  const availableS = props.endS - (props.raceStartS ?? props.startS);
  return (
    <div className="flex items-center gap-2">
      <Button
        variant="secondary"
        size="sm"
        icon={<Icon name="download" />}
        disabled={!exporting && availableS < MIN_HIGHLIGHT_EXPORT_SECONDS}
        onClick={exporting ? stop : begin}
        title={`Export a 4–8 minute MP4 race edit with the recorded car liveries and race audio. Requires 4 minutes recorded.`}
      >
        {exporting ? `Exporting ${Math.min((activeRef.current?.index ?? 0) + 1, activeRef.current?.clips.length ?? 1)}/${activeRef.current?.clips.length ?? 1}` : "Export highlights"}
      </Button>
      {error ? <span role="alert" className="max-w-64 text-[11px] text-red-300">{error}</span> : null}
      {status ? <span role="status" className="max-w-64 text-[11px] text-lc-fog">{status}</span> : null}
      {!exporting && availableS < MIN_HIGHLIGHT_EXPORT_SECONDS ? (
        <span className="text-[11px] text-lc-fog">Record 4:00 of race time to unlock highlights.</span>
      ) : null}
    </div>
  );
}
