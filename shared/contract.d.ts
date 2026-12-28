// The Hearth game-module contract, as types. This is the single source of truth for the shapes
// a game implements and the ctx it is handed. See docs/07 for the prose spec.
//
// This file emits NO runtime code — it is types only (docs/10 §Layer D: typecheck, no build).
// A game references these from JSDoc, e.g.:
//   /** @typedef {import('../../shared/contract.js').GameInstance} GameInstance */
// (import the ".js" specifier — under NodeNext, TS resolves it to this .d.ts.)

import type { ControlScheme, ControlButton, ControlSlot, Panel, PanelChoice, PanelInput } from "./protocol.js";

/** The player identity a game sees — never the internal socket record. */
export interface Player {
  id: string;
  name: string;
  slot: number;
  color: string;
  /** True for a lobby bot (docs/16). Only games whose manifest says `bots: true` ever see one; such a
   * game must make its bots act inside `tick()` — no input or action ever arrives for them. */
  bot?: boolean;
  /** Who they chose in the lobby: an id from shared/crew.js. Optional; a game that ignores it works as before. */
  char?: string;
}

/** Clamped controller axes, already validated by the platform (each in [-1, 1]). `ax`/`ay` are the
 * aim stick (`aimStick: true`, docs/17 §T0); they are always 0 for schemes without one. Each axis is
 * clamped on its own, so a pair's length can reach √2 — normalise it if length matters. */
export interface InputVector {
  dx: number;
  dy: number;
  ax: number;
  ay: number;
}

/**
 * The ONLY surface through which a game touches the outside world (docs/07). A game must not
 * import platform internals or another game — everything it needs is here.
 */
export interface GameContext {
  /** The room's join code (uppercase, e.g. "K7Q2"). */
  roomCode: string;
  /** Current players in the room (identity only). */
  players(): Player[];
  /** Queue a one-shot event for this tick's broadcast — juice for the renderer, not state. */
  broadcastEvent(event: unknown): void;
  /** Deterministic-friendly RNG in [0, 1). Use instead of Math.random so tests can seed it later. */
  rng(): number;
  /** Monotonic-ish wall clock in ms. Use for timestamps; advance the sim off `dt`, not this. */
  now(): number;
}

/**
 * The instance a game's `createGame(ctx)` returns. `isOver` / `end` are optional; the rest are
 * required. `getState()` must return plain, JSON-serializable data (broadcast every tick).
 */
export interface GameInstance {
  onPlayerJoin(player: Player): void;
  onPlayerLeave(player: Player): void;
  onInput(player: Player, input: InputVector): void;
  onAction(player: Player, action: string, data?: unknown): void;
  tick(dt: number): void;
  getState(): unknown;
  /** Private per-player phone UI (docs/22 §3, needs `controls.panel: true`). Polled ~10×/s per connected human;
   * sent to THAT phone only when it changed. Return null for "nothing to show". Never put secrets in getState(). */
  getPanel?(player: Player): Panel | null;
  isOver?(): boolean;
  end?(): void;
}

/** The server-side factory a game module must export as `createGame`. */
export type CreateGame = (ctx: GameContext) => GameInstance;

/**
 * The big-screen renderer a game's `screen/index.js` returns from `mount(root)`. It only draws;
 * the shell owns the socket, lobby, and audio.
 */
export interface GameScreen {
  /** Draw one frame from the latest broadcast state. */
  render(state: any): void;
  /** Handle a one-shot event from `ctx.broadcastEvent` (particles, shake, sfx). */
  onEvent?(event: any): void;
  /** The big screen was resized — re-measure the canvas. */
  resize?(): void;
  /** Tear down: remove DOM, stop loops. */
  unmount(): void;
}

/** The `mount` export of a game's `screen/index.js`. */
export type MountScreen = (root: HTMLElement) => GameScreen;

/** A game's `game.json` manifest. */
export interface Manifest {
  id: string;
  name: string;
  minPlayers: number;
  maxPlayers: number;
  /** Sim rate in Hz; defaults to the platform's TICK_HZ (30) when omitted. */
  tickRate?: number;
  /** Content label for the lobby (e.g. "family"). */
  content?: string;
  server?: string;
  screen?: string;
  controls?: string;
  /** Filename of a thumbnail within the game folder, if any. */
  thumbnail?: string;
  /** Opt in to lobby bots (docs/16): the game then receives bot players (`Player.bot`) and must
   * make them act on its own. Without it, bots sit out and never reach the game. */
  bots?: boolean;
  /** On the shelf with a "coming soon" label, but nobody can start it (docs/09). HEARTH_ALL_GAMES=1 lifts it while working on the game. */
  comingSoon?: boolean;
}

/**
 * A game's `controls.js` scheme (docs/07 §controls). `layout: "gamepad"` opts into the landscape
 * pad: stick on the left thumb, buttons placed by `slot` — face diamond `south|east|west|north`,
 * shoulders `l1|r1`. `aimStick: true` (gamepad only) swaps the face diamond for a second, aim stick
 * on the right thumb (`ax`/`ay` in `onInput`), leaving the shoulders. `tilt: true` (gamepad + stick)
 * lets a phone in the iOS app steer by tilting: the tilt arrives as the move stick's `dx` (docs/20 §3).
 * Without `layout` the controller keeps the default portrait column.
 */
export type { ControlScheme, ControlButton, ControlSlot, Panel, PanelChoice, PanelInput };
