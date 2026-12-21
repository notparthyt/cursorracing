/**
 * Short-lived connection servers from Baton or Cloudflare, for players whose networks block a direct link
 * (strict routers, mobile data). They are only handed out through a room's socket (room.ts), never from an open
 * endpoint: traffic through them is billed to this account.
 */
import type { Env } from "./types";

/** One entry of RTCPeerConnection's `iceServers` */
export interface IceServer {
  urls: string | string[];
  username?: string;
  credential?: string;
}

/** Longer than any race session: an allocation is refreshed with the same credentials for as long as it lives */
const CREDENTIAL_TTL_S = 6 * 3600;
const REQUEST_TIMEOUT_MS = 4000;

const isIceUrl = (u: unknown): u is string => typeof u === "string" && u.length <= 256 && /^(stun|turns?):/i.test(u);

/** Keeps well-formed servers only, and no port-53 URLs (browsers time out on them) */
export function cleanIceServers(raw: unknown): IceServer[] {
  if (!Array.isArray(raw)) return [];
  const out: IceServer[] = [];
  for (const entry of raw.slice(0, 8)) {
    if (typeof entry !== "object" || entry === null) continue;
    const e = entry as Record<string, unknown>;
    const urls = (Array.isArray(e.urls) ? e.urls : [e.urls]).filter(isIceUrl).filter((u) => !/:53(\?|$)/.test(u));
    if (urls.length === 0) continue;
    const server: IceServer = { urls };
    if (typeof e.username === "string" && e.username.length <= 512) server.username = e.username;
    if (typeof e.credential === "string" && e.credential.length <= 512) server.credential = e.credential;
    out.push(server);
  }
  return out;
}

const batonHost = (env: Env) => env.BATON_HOST ?? "global.turn.getbaton.io";
function batonConfigured(env: Env): boolean {
  const host = batonHost(env);
  return Boolean(env.BATON_TURN_SECRET?.trim() &&
    /^[a-zA-Z0-9_.-]{1,128}$/.test(env.BATON_PROJECT ?? "") &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(host) &&
    host.length <= 220);
}

export const turnConfigured = (env: Env): boolean =>
  batonConfigured(env) || Boolean(env.TURN_KEY_ID && env.TURN_KEY_API_TOKEN);

// TURN REST as specified by Baton. Sign the timestamp and project locally with
// the literal UTF-8 secret, not its hex decoding. Only the expiring MAC leaves the worker.
async function batonIce(env: Env): Promise<IceServer[]> {
  const host = batonHost(env);
  const username = `${Math.floor(Date.now() / 1000) + 3600}:${env.BATON_PROJECT}`;
  const utf8 = new TextEncoder();
  const key = await crypto.subtle.importKey("raw", utf8.encode(env.BATON_TURN_SECRET),
    { name: "HMAC", hash: "SHA-1" }, false, ["sign"]);
  const signature = await crypto.subtle.sign("HMAC", key, utf8.encode(username));
  return [{
    username, credential: btoa(String.fromCharCode(...new Uint8Array(signature))),
    urls: [`stun:${host}:3478`, `turn:${host}:3478?transport=udp`,
      `turn:${host}:3478?transport=tcp`, `turns:${host}:443?transport=tcp`],
  }];
}

/** Fresh connection servers; [] when no key is configured or the service can't be reached (players connect directly) */
export async function generateIceServers(env: Env, fetcher: typeof fetch = fetch): Promise<IceServer[]> {
  if (!turnConfigured(env)) return [];
  try {
    if (batonConfigured(env)) return await batonIce(env);
    const res = await fetcher(
      `https://rtc.live.cloudflare.com/v1/turn/keys/${encodeURIComponent(env.TURN_KEY_ID ?? "")}/credentials/generate-ice-servers`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${env.TURN_KEY_API_TOKEN}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ttl: CREDENTIAL_TTL_S }),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      },
    );
    if (!res.ok) return [];
    const body = (await res.json()) as { iceServers?: unknown };
    return cleanIceServers(body.iceServers);
  } catch {
    return [];
  }
}
