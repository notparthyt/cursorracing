"use client";

import React, { useMemo } from "react";
import { useTranslations } from "use-intl/react";
import type { CarTelemetry } from "@/types/f1";
import {
  AI_RACE_INTRO_S,
  BIG_JUMP_START_PENALTY_S,
  JUMP_START_PENALTY_S,
  ROLLING_BIG_SPEED_PENALTY_S,
  ROLLING_SPEED_PENALTY_S,
} from "@/lib/sim/race-start";
import { Badge } from "@/components/ui/Badge";
import { Icon } from "@/components/ui/icons/Icon";
import { HUD_GLASS } from "./hud-format";
import { SkinBanner, SkinTag, useHudSkin } from "./styles/third-party-skin";

type StartNotice = NonNullable<CarTelemetry["startNotice"]>;

/** CR RACE ident that fades away before the AI standing-start lights begin */
export const CRRaceIntro: React.FC<{ remainingS: number }> = ({ remainingS }) => {
  const progress = Math.max(0, Math.min(1, 1 - remainingS / AI_RACE_INTRO_S));
  const reveal = Math.min(1, progress / 0.16);
  const fade = 1 - Math.max(0, Math.min(1, (progress - 0.72) / 0.28));
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-(--z-lc-results) grid place-items-center overflow-hidden bg-[#0b0b0e]"
      style={{ opacity: fade }}
    >
      <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_50%_45%,#202027_0%,#0b0b0e_72%)]" />
      <div
        className="relative flex flex-col items-center gap-5 sm:gap-7"
        style={{
          opacity: reveal,
          transform: `translateY(${(1 - reveal) * 18}px) scale(${0.92 + reveal * 0.08})`,
        }}
      >
        <div className="flex items-center gap-3 sm:gap-6">
          <span className="lc-disp text-[clamp(4rem,15vw,10rem)] leading-none font-black italic tracking-[-0.06em] text-white">CR</span>
          <span aria-hidden="true" className="h-[clamp(3rem,10vw,7rem)] w-1.5 -skew-x-12 bg-[#e10000] sm:w-2" />
          <span className="lc-disp text-[clamp(4rem,15vw,10rem)] leading-none font-black italic tracking-[-0.04em] text-[#e10000]">RACE</span>
        </div>
        <span className="lc-mono text-[11px] font-bold tracking-[0.42em] text-white/65 sm:text-[13px]">CURSOR RACING</span>
        <div className="flex items-center gap-2" aria-hidden="true">
          {Array.from({ length: 5 }, (_, i) => (
            <span
              key={i}
              className="size-2.5 rounded-full sm:size-3"
              style={{
                backgroundColor: progress > 0.08 + i * 0.1 ? "#e10000" : "rgba(255,255,255,0.16)",
                boxShadow: progress > 0.08 + i * 0.1 ? "0 0 16px rgba(225,0,0,0.75)" : "none",
              }}
            />
          ))}
        </div>
      </div>
      <div
        aria-hidden="true"
        className="absolute inset-x-0 bottom-[18%] h-1 origin-center bg-[#e10000]"
        style={{ transform: `scaleX(${reveal * fade})` }}
      />
    </div>
  );
};

/** "4:32" */
const clock = (s: number) => {
  const whole = Math.max(0, Math.ceil(s));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, "0")}`;
};

/**
 * The one-line launch tip for the start coming: hold the clutch and the revs on a manual start, the formation speed on
 * a rolling one, each with its time penalty when the room gives them. Nothing for an assisted start (the car is held)
 */
export function useLaunchTip(launch: StartNotice["launch"] | undefined, penalties: boolean): string | null {
  const tx = useTranslations("hud.startCountdown");
  return useMemo(() => {
    if (launch === "manual") {
      return penalties ? tx("manualTipPenalty", { small: JUMP_START_PENALTY_S, big: BIG_JUMP_START_PENALTY_S }) : tx("manualTip");
    }
    if (launch === "rolling") {
      return penalties
        ? tx("rollingTipPenalty", { small: ROLLING_SPEED_PENALTY_S, big: ROLLING_BIG_SPEED_PENALTY_S })
        : tx("rollingTip");
    }
    return null;
  }, [tx, launch, penalties]);
}

/**
 * The clock to a scheduled race's lights (issue #222), one small pill at the top as qualifying's clock is, while the
 * player drives around waiting for its grid to form; on the grid the lights' own countdown takes over. The HUD toggle
 * clears it with the other panels
 */
export const StartClock: React.FC<{ notice: StartNotice }> = ({ notice }) => {
  const skin = useHudSkin();
  const tx = useTranslations("hud.startCountdown");
  // The clock re-renders every frame: its words are read once per language
  const words = useMemo(() => ({ label: tx("clock"), badge: tx("badge") }), [tx]);
  const time = clock(notice.leftS);
  if (skin !== null) {
    return (
      <SkinBanner role="timer" aria-label={words.label} cut="sm" className="relative inline-flex h-8 items-center gap-2 pe-3.5 ps-1.5">
        <SkinTag className="px-2 py-0.5 text-[11px] font-bold uppercase">{words.badge}</SkinTag>
        <span className="lc-data text-[15px] leading-none">{time}</span>
      </SkinBanner>
    );
  }
  return (
    <div role="timer" aria-label={words.label} className={`relative inline-flex h-8 items-center gap-2 rounded-full pe-3.5 ps-1.5 text-lc-chalk ${HUD_GLASS}`}>
      <Badge tone="neutral" variant="solid" size="sm" icon="time">
        {words.badge}
      </Badge>
      <span className="lc-data text-[15px] leading-none">{time}</span>
    </div>
  );
};

/**
 * On the grid before the lights (issue #222), in place of the assisted start's "hold the throttle": a manual start's
 * tip, since the throttle held with the clutch out takes the car away at the first light, a jump start; or a rolling
 * start's, to hold the formation speed to the green flag
 */
export const GridLaunchTip: React.FC<{ launch: "manual" | "rolling"; penalties: boolean }> = ({ launch, penalties }) => {
  const skin = useHudSkin();
  const tip = useLaunchTip(launch, penalties);
  if (!tip) return null;
  if (skin !== null) {
    return (
      <SkinBanner cut="sm" className="inline-flex min-h-10 items-center gap-2.5 py-1.5 pe-4 ps-3">
        <Icon name="play" size="xs" />
        <span dir="auto" className="text-[13px] font-semibold sm:text-[14px]">{tip}</span>
      </SkinBanner>
    );
  }
  return (
    <div className={`inline-flex min-h-10 items-center gap-2.5 rounded-lc-row py-1.5 pe-4 ps-3 ${HUD_GLASS}`}>
      <Icon name="play" size="xs" className="text-lc-volt" />
      <span dir="auto" className="lc-title text-[13px] text-lc-chalk sm:text-[14px]">{tip}</span>
    </div>
  );
};
