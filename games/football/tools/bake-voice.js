#!/usr/bin/env node
// Couch Cup voice bake (run by hand, not in CI): voice/lines.json -> assets/voice/<id>.mp3 + manifest.json via ElevenLabs.
//   node games/football/tools/bake-voice.js voices [--search text] [--accent british]
//   node games/football/tools/bake-voice.js audition --voice <id> [--out dir] [--model eleven_v4]
//   node games/football/tools/bake-voice.js bake --voice <id> [--only id1,id2] [--force] [--model eleven_v4]
//   node games/football/tools/bake-voice.js sfx --text "a crowd roars" --dur 2.5 --out /tmp/x.mp3 [--influence 0.4]
// Key: ELEVENLABS_API_KEY in the env, else .env.local at the repo root (written by `npx @elevenlabs/cli onboard`), else
// ~/.config/hearth/elevenlabs.env (KEY=value lines). Never printed.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { mp3Duration } from "./mp3.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const LINES = path.join(HERE, "../voice/lines.json");
const OUT = path.join(HERE, "../assets/voice");
const API = "https://api.elevenlabs.io/v1";
const AUDITION = ["goal-01", "panna-01", "kickoff-01"];

/** Parse `KEY=value` lines (comments, quotes and `export ` tolerated). @param {string} text */
export function parseEnv(text) {
  /** @type {Record<string, string>} */ const o = {};
  for (const raw of text.split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_]\w*)\s*=\s*(.*?)\s*$/.exec(raw);
    if (m && !raw.trim().startsWith("#")) o[m[1]] = m[2].replace(/^(["'])(.*)\1$/, "$2");
  }
  return o;
}

function apiKey() {
  if (process.env.ELEVENLABS_API_KEY) return process.env.ELEVENLABS_API_KEY;
  for (const f of [path.join(HERE, "../../../.env.local"), path.join(os.homedir(), ".config/hearth/elevenlabs.env")]) {
    try { const k = parseEnv(fs.readFileSync(f, "utf8")).ELEVENLABS_API_KEY; if (k) return k; } catch { /* next */ }
  }
  return "";
}

/** @param {string[]} argv */
export function parseArgs(argv) {
  /** @type {Record<string, string | boolean>} */ const f = {};
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith("--")) { const nx = argv[i + 1]; if (nx === undefined || nx.startsWith("--")) f[a.slice(2)] = true; else { f[a.slice(2)] = nx; i++; } }
    else pos.push(a);
  }
  return { cmd: pos[0], flags: f };
}

/** Voice settings: v4 takes only stability + similarity (emotion comes from the audio tags); v3 only accepts
 * stability 0 / 0.5 / 1 (0 = Creative). @param {string} model @param {boolean} [plain] drop style/speaker boost */
export function voiceSettings(model, plain = false) {
  if (model.startsWith("eleven_v4")) return { stability: 0.35, similarity_boost: 0.75 };
  const s = { stability: model === "eleven_v3" ? 0.0 : 0.3, similarity_boost: 0.8, style: 0.6, use_speaker_boost: true };
  if (plain) return { stability: s.stability, similarity_boost: s.similarity_boost };
  return s;
}

/** Sound Effects API body: duration clamped to 0.5..22 s, prompt_influence to 0..1 (default 0.4).
 * @param {string} text @param {number} dur @param {number} [influence] */
export function sfxBody(text, dur, influence = 0.4) {
  const d = Number.isFinite(dur) ? Math.max(0.5, Math.min(22, dur)) : 2.5, i = Number.isFinite(influence) ? Math.max(0, Math.min(1, influence)) : 0.4;
  return { text: String(text), duration_seconds: d, prompt_influence: i };
}

const sleep = (/** @type {number} */ ms) => new Promise((r) => setTimeout(r, ms));
const die = (/** @type {string} */ m) => { console.error(m); process.exit(1); };

/** @param {string} url */
async function getJson(url) {
  const r = await fetch(url, { headers: { "xi-api-key": apiKey() } });
  if (!r.ok) die(`GET ${url.split("?")[0]} -> ${r.status} ${await r.text()}`);
  return r.json();
}

/** Synthesize one line to an mp3 Buffer. Retries 429/5xx up to 3 times; a 4xx stops with the body printed.
 * @param {{ voice: string, model: string, text: string }} o */
async function synth({ voice, model, text }) {
  let plain = false;
  for (let attempt = 0; ; ) {
    const r = await fetch(`${API}/text-to-speech/${encodeURIComponent(voice)}?output_format=mp3_44100_64`, {
      method: "POST",
      headers: { "xi-api-key": apiKey(), "content-type": "application/json", accept: "audio/mpeg" },
      body: JSON.stringify({ text, model_id: model, voice_settings: voiceSettings(model, plain) }),
    });
    if (r.ok) return Buffer.from(await r.arrayBuffer());
    const body = await r.text();
    if (r.status === 429 || r.status >= 500) {
      if (++attempt > 3) die(`ElevenLabs ${r.status} after 3 retries: ${body}`);
      await sleep(1500 * 2 ** attempt); continue;
    }
    if (r.status === 400 || r.status === 422) {
      if (!plain && /style|speaker_boost|stability/i.test(body)) { plain = true; console.warn("settings rejected, retrying without style/speaker boost"); continue; }
    }
    die(`ElevenLabs ${r.status}: ${body}`); // 4xx: show it and stop
  }
}

/** One generated sound effect to `--out` (an mp3). @param {Record<string, string | boolean>} f */
async function cmdSfx(f) {
  if (typeof f.text !== "string" || typeof f.out !== "string") die("sfx needs --text \"...\" --out <file.mp3> [--dur 2.5] [--influence 0.4]");
  const r = await fetch(`${API}/sound-generation`, {
    method: "POST",
    headers: { "xi-api-key": apiKey(), "content-type": "application/json", accept: "audio/mpeg" },
    body: JSON.stringify(sfxBody(f.text, Number(f.dur ?? 2.5), f.influence === undefined ? undefined : Number(f.influence))),
  });
  if (!r.ok) die(`ElevenLabs ${r.status}: ${await r.text()}`);
  const buf = Buffer.from(await r.arrayBuffer());
  fs.mkdirSync(path.dirname(path.resolve(f.out)), { recursive: true });
  fs.writeFileSync(f.out, buf);
  console.log(`${f.out} (${buf.length} B, ${mp3Duration(buf).toFixed(2)} s)`);
}

function loadLines() {
  const j = JSON.parse(fs.readFileSync(LINES, "utf8"));
  return /** @type {Record<string, [string, string][]>} */ (j.lines);
}

async function cmdVoices(/** @type {Record<string, string | boolean>} */ f) {
  /** @type {any[]} */ const rows = [];
  const mine = await getJson(`${API}/voices`);
  for (const v of mine.voices || []) rows.push({ id: v.voice_id, name: v.name, accent: v.labels?.accent, desc: v.description || v.labels?.descriptive, preview: v.preview_url });
  if (typeof f.search === "string") {
    const q = new URLSearchParams({ search: f.search, page_size: "30" });
    if (typeof f.accent === "string") q.set("accent", f.accent);
    const shared = await getJson(`${API}/shared-voices?${q}`);
    for (const v of shared.voices || []) rows.push({ id: v.voice_id, name: v.name, accent: v.accent, desc: v.description, preview: v.preview_url });
  }
  for (const r of rows) console.log([r.id, r.name, r.accent || "-", (r.desc || "-").replace(/\s+/g, " ").slice(0, 120), r.preview || "-"].join(" | "));
}

async function cmdAudition(/** @type {Record<string, string | boolean>} */ f) {
  const voice = String(f.voice || process.env.HEARTH_VOICE_ID || ""), model = String(f.model || "eleven_v4");
  if (!voice) die("--voice <id> required");
  const dir = typeof f.out === "string" ? f.out : path.join(os.tmpdir(), "hearth-voice-audition");
  fs.mkdirSync(dir, { recursive: true });
  const all = Object.values(loadLines()).flat();
  for (const id of AUDITION) {
    const line = all.find((l) => l[0] === id);
    if (!line) continue;
    const file = path.join(dir, `${voice}-${id}.mp3`);
    fs.writeFileSync(file, await synth({ voice, model, text: line[1] }));
    console.log(file);
  }
}

async function cmdBake(/** @type {Record<string, string | boolean>} */ f) {
  const voice = String(f.voice || process.env.HEARTH_VOICE_ID || ""), model = String(f.model || "eleven_v4");
  if (!voice) die("--voice <id> required");
  const only = typeof f.only === "string" ? new Set(f.only.split(",").map((s) => s.trim()).filter(Boolean)) : null;
  const lines = loadLines();
  fs.mkdirSync(OUT, { recursive: true });
  /** @type {Record<string, { id: string, file: string, dur: number }[]>} */ const manifest = {};
  for (const [cat, arr] of Object.entries(lines)) {
    manifest[cat] = [];
    for (const [id, text] of arr) {
      const file = path.join(OUT, `${id}.mp3`);
      const want = only ? only.has(id) : !fs.existsSync(file) || f.force === true;
      if (want) {
        process.stdout.write(`baking ${id} ... `);
        fs.writeFileSync(file, await synth({ voice, model, text }));
        console.log("ok");
        await sleep(400);
      }
      if (fs.existsSync(file)) manifest[cat].push({ id, file: `${id}.mp3`, dur: Math.round(mp3Duration(fs.readFileSync(file)) * 100) / 100 });
    }
  }
  let name = voice;
  try { // a shared-library voice may not be readable: keep the id as its name
    const r = await fetch(`${API}/voices/${encodeURIComponent(voice)}`, { headers: { "xi-api-key": apiKey() } });
    if (r.ok) name = (await r.json()).name || name;
  } catch { /* offline */ }
  fs.writeFileSync(path.join(OUT, "manifest.json"), JSON.stringify({ voice: { id: voice, name }, model, lines: manifest }, null, 2) + "\n");
  console.log(`manifest written (${Object.values(manifest).flat().length} clips)`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const { cmd, flags } = parseArgs(process.argv.slice(2));
  if (!["voices", "audition", "bake", "sfx"].includes(cmd)) die("usage: bake-voice.js voices|audition|bake|sfx [--voice id] [--search text] [--accent a] [--only ids] [--force] [--model m] [--out dir]");
  if (!apiKey()) die("ELEVENLABS_API_KEY not set (env, .env.local or ~/.config/hearth/elevenlabs.env)");
  if (cmd === "voices") await cmdVoices(flags);
  else if (cmd === "audition") await cmdAudition(flags);
  else if (cmd === "sfx") await cmdSfx(flags);
  else await cmdBake(flags);
}
