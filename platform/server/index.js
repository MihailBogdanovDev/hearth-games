// @ts-check
// Hearth CLI: `npm start` / `npm run online`. The server itself lives in app.js (also used by the Electron shell).

import { startServer } from "./app.js";

const server = await startServer({ online: process.env.HEARTH_ONLINE === "1" || process.argv.includes("--online") });
for (const sig of ["SIGINT", "SIGTERM"]) process.once(sig, () => { server.close().finally(() => process.exit(0)); });
