import React from "react";
import { withBasePath } from "@/lib/base-path";

export type LogoTone = "on-dark" | "on-light" | "mono";

export interface LibreCorsaLogoProps {
  variant?: "full" | "compact" | "mark";
  size?: "sm" | "md" | "lg";
  className?: string;
  subtitle?: string;
  tone?: LogoTone;
}

export interface LibreCorsaMarkProps {
  className?: string;
  title?: string;
  tone?: LogoTone;
  detail?: "auto" | "full" | "small";
}

const SIZES = {
  sm: { mark: "h-6 w-[4.5rem]", word: "text-lg", gap: "gap-2" },
  md: { mark: "h-8 w-24", word: "text-2xl", gap: "gap-3" },
  lg: {
    mark: "h-[clamp(1.75rem,min(10vw,8vh),3.25rem)] w-[clamp(5.5rem,min(29vw,18vh),10rem)]",
    word: "text-[clamp(1.5rem,min(8.4vw,7vh),2.6rem)]",
    gap: "gap-[clamp(0.75rem,3.5vw,1rem)]",
  },
} as const;

export const LibreCorsaMark: React.FC<LibreCorsaMarkProps> = ({
  className = "h-10 w-10",
  title = "CursorRacing",
}) => (
  <span
    aria-label={title}
    className={`inline-flex shrink-0 items-center justify-center ${className}`}
  >
    <img
      alt=""
      aria-hidden="true"
      className="h-full w-full object-contain"
      draggable={false}
      src={withBasePath("/branding/cursor-racing-logo.png")}
    />
  </span>
);

export const LibreCorsaLogo: React.FC<LibreCorsaLogoProps> = ({
  variant = "full",
  size,
  className = "",
  subtitle = "F1-inspired sim racing",
  tone = "on-dark",
}) => {
  if (variant === "mark") return <LibreCorsaMark className={className || "h-10 w-10"} />;
  const dimensions = SIZES[size ?? (variant === "compact" ? "sm" : "md")];
  const primaryText = tone === "on-light" ? "text-lc-void" : "text-lc-chalk";
  const accentText = tone === "mono" ? "text-current" : "text-lc-volt";

  return (
    <div
      translate="no"
      aria-label="CursorRacing"
      className={`inline-flex max-w-full items-center select-none ${dimensions.gap} ${className}`}
    >
      <LibreCorsaMark className={dimensions.mark} />
      <div className="flex min-w-0 flex-col justify-center">
        <div className={`${dimensions.word} font-lc-display leading-none font-bold tracking-tight`}>
          <span className={primaryText}>Cursor</span>
          <span className={accentText}>Racing</span>
        </div>
        {variant === "full" ? (
          <span className="mt-1.5 font-lc-mono text-[10px] font-bold tracking-[0.18em] text-lc-slate uppercase">
            {subtitle}
          </span>
        ) : null}
      </div>
    </div>
  );
};
