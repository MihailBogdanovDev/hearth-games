// @ts-check
// The room info the big screen reads (MSG.ROOM), built the same way in Node and in the browser tab (docs/38 §2).

import { shelf } from "./shelf.js";

/**
 * @param {{ room: import('./rooms.js').Room, games: Map<string, import('./registry.js').GameDef>,
 *   url: string, lanUrl?: string | null, lanLabel?: string, qr: string, build?: string, online: unknown }} o
 */
export function roomView({ room, games, url, lanUrl, lanLabel, qr, build, online }) {
  return {
    code: room.code,
    url,
    lanUrl,
    lanLabel,
    qr,
    games: shelf(games),
    players: room.roster(),
    admin: room.adminId(),
    status: room.status,
    build,
    online,
  };
}
