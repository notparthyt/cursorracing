import { handleApi } from "../api/index";
import type { Env } from "../api/types";

export { RoomServer } from "../api/room";
export { LapRecordManager } from "../api/lap-record-manager";

/** CursorRacing's dedicated room API. Static files are served by the web host. */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const path = url.pathname.replace(/\/+$/, "");
    if (path !== "/api/config" && path !== "/api/records" && !/^\/api\/rooms\/[A-Za-z0-9]{3,6}$/.test(path)) {
      return new Response("Not found", { status: 404 });
    }
    return handleApi(request, env, url);
  },
};
