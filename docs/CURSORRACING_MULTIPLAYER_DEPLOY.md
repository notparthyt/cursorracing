# CursorRacing multiplayer deployment

The Vercel static export serves the game. The dedicated Cloudflare Worker handles room signaling and issues short-lived
Baton TURN credentials. Baton relays WebRTC traffic when a direct connection fails. The Worker uses a Durable Object per
room. The existing LibreCorsa Worker and its resources remain separate.

## Cloudflare

Authenticate Wrangler to the CursorRacing Cloudflare account. Set `CLOUDFLARE_ACCOUNT_ID` and
`CURSORRACING_WEB_ORIGIN` to the exact HTTPS origin of the Vercel site, for example `https://cursorracing.vercel.app`.
Keep `BATON_PROJECT`, `BATON_TURN_SECRET` and optional `BATON_HOST` in the local ignored `.env` or secure environment.
Then run `node scripts/site/deploy-cursorracing-worker.mjs --deploy`. The script uploads the secrets through Wrangler's
secret file mechanism and removes its temporary file afterward. Never commit `.env` or put the TURN secret in a
`NEXT_PUBLIC_` variable. Use the relay host shown in the Baton dashboard if it differs from the default.

The Worker prints its HTTPS URL. Check `/api/config` for `rooms: true` and `relay: true`. Room sockets accept only the
configured website origin, the existing CursorRacing GitHub Pages origin, and the Worker's own origin. Change
`CURSORRACING_WEB_ORIGIN` and redeploy if the site domain changes. Preview domains need their own explicit allowlist.

## Vercel

Import the CursorRacing repository and enable Git LFS support in the project Git settings. The included `vercel.json`
builds the static export, checks asset clearance and uses the existing CursorRacing asset hosts for large models.
Set `CURSORRACING_API_URL` to the Worker URL plus `/api` and `CURSORRACING_SITE_URL` to the exact production HTTPS origin.
Select Node.js 24. Deploy from the intended branch. The build refuses to proceed without an API URL and site origin.

Join a room from two devices on different networks. Check the browser's WebRTC diagnostics for a selected `relay`
candidate on the Baton host when direct connectivity is unavailable. TURN traffic may incur Baton charges.
