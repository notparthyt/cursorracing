import { isTouchDevice } from "@/lib/input/touch-input";

/**
 * A standalone headset's own browser: Meta Quest Browser ("OculusBrowser", "Quest 3"), Pico, Wolvic, Vision Pro aside
 * (Safari there reports as a Mac). Their browsers call themselves desktop Linux ("X11; Linux x86_64") with a fine
 * pointer, so the game took a Quest for a desktop: High graphics, 4x MSAA, uncompressed textures and the heaviest
 * sky, on a phone chip.
 */
const STANDALONE_HEADSET = /OculusBrowser|\bQuest\b|Pico ?Browser|PicoBrowser|\bPico\b|Wolvic|Mobile VR/i;
const PHONE_USER_AGENT = /Android.*Mobile|iPhone|iPod|IEMobile|Windows Phone/i;

export type MobileGraphicsMode = "auto" | "on" | "off";

export interface MobileGraphicsDevice {
  phone: boolean;
  deviceMemoryGiB?: number;
  logicalProcessors?: number;
}

/** Auto mode favours handhelds and devices with limited memory or CPU headroom. */
export function autoMobileGraphicsModeFor(device: MobileGraphicsDevice): boolean {
  return (
    device.phone ||
    (typeof device.deviceMemoryGiB === "number" &&
      Number.isFinite(device.deviceMemoryGiB) &&
      device.deviceMemoryGiB > 0 &&
      device.deviceMemoryGiB <= 4) ||
    (typeof device.logicalProcessors === "number" &&
      Number.isFinite(device.logicalProcessors) &&
      device.logicalProcessors > 0 &&
      device.logicalProcessors <= 4)
  );
}

export function isStandaloneHeadset(ua: string | undefined = typeof navigator === "undefined" ? undefined : navigator.userAgent): boolean {
  return Boolean(ua && STANDALONE_HEADSET.test(ua));
}

/**
 * A phone-class GPU: a phone or tablet, or a standalone headset. The graphics choices made for phones (Medium by
 * default, automatic quality, no MSAA, compressed textures, the lighter reflection probe and sky) follow this rather
 * than the touch screen, which still decides the touch controls alone.
 */
export function mobileClassGpu(): boolean {
  return isTouchDevice() || isStandaloneHeadset();
}

/** The Auto choice is checked at runtime so a saved profile follows the device it is opened on. */
export function autoMobileGraphicsMode(): boolean {
  if (typeof navigator === "undefined") return false;
  const nav = navigator as Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } };
  return autoMobileGraphicsModeFor({
    phone:
      mobileClassGpu() ||
      nav.userAgentData?.mobile === true ||
      PHONE_USER_AGENT.test(nav.userAgent),
    deviceMemoryGiB: nav.deviceMemory,
    logicalProcessors: nav.hardwareConcurrency,
  });
}

export function mobileGraphicsModeEnabled(mode: MobileGraphicsMode): boolean {
  if (mode === "on") return true;
  if (mode === "off") return false;
  return autoMobileGraphicsMode();
}
