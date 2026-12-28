// @ts-check
// Names of the events between the big-screen page and the tab host in its worker (docs/38 §3). Everything else that
// crosses is the wire protocol (shared/protocol.js). Messages are `{ ev, data }` both ways.

export const HOST = {
  // fatal: this worker cannot host at all; the page drops it and the next start() makes another
  STATE: "host-state", // worker -> page: { state: "opening" | "open" | "asleep" | "taken" | "error", message?, fatal? }
  START: "host-start", // page -> worker: { resume: RoomKey | null }; also wakes and retries
  KEY: "host-key", // worker -> page: RoomKey, to keep for a reload
};
