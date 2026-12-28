# 34 — Bonk Brawl (arcade fighter, replaces Cage Night)

Status: **built 2026-11-14** (branch `game/fight/arcade`; §12 "As built"). Was: spec, 2026-11-13. Replaces the Cage Night rules (docs/33) inside `games/fight/`. The old game is kept at the tag
`archive/cage-night`. Research: `~/hearth-art/research/fight/arcade.md`; it covers frame data for SF6, Tekken 8, MK1 and Smash,
touch-control findings, meter systems and bot AI. Working name **Bonk Brawl**; the game id stays `fight`.

## 1. What and why

The owner wants an arcade fighter, not a sim: **snappy movement, mainly punches and simple combos, and ultimates.** It draws on Street
Fighter, Mortal Kombat, Tekken and Smash. Gameplay should be simple, fast and engaging. The owner's choices (2026-11-13):

| Question | Choice |
|---|---|
| Style | **SF/MK 2D plane.** Side-on camera; fighters move on one line: walk, dash, jump. |
| Players | **1v1 + bracket**, plus a **2v2 tag** mode |
| Ultimates | **Meter super.** The meter fills on hit and on being hit; one button fires a cinematic super. |
| Old game | **Replace in `games/fight`.** Keep the actors, crew skins, bracket, crowd, HUD shell and sound; remove the MMA systems. |

Kept from docs/33:
- Content rules (§1): cartoon animals and comic POW bursts. No blood, injuries or chokes. No real names, brands, voices or announcer imitation.
- `content: "teen"`.
- The six crew animals.
- Phones that aren't fighting predict and cheer.
- Bots fill the bracket.

**Design rules from the research (load-bearing):**
1. **Phone lag is about 3–6 ticks.** Nothing may need a timing window under 6 ticks: no parries, no hit-confirms, no motion inputs.
2. **Strings are automatic.** Mashing LIGHT gives a 3-hit string that looks good, but mashing is never the best play: the ender is −11 on block (R37) and grabs beat it.
3. **Block is a held button**, not hold-back. Thumbs drift on glass.
4. **RPS triangle:** strike beats grab, grab beats block, block beats strike.
5. **Anything a player must react to has a tell of at least 12 ticks:** jumps, heavies and ults.

## 2. Format

| Mode | Players | Match | Round |
|---|---|---|---|
| **Duel** (default) | 1v1. The bracket takes 2–8 entrants and bots fill the gaps. | First to 2 rounds; the final is first to 3 | 45 s, HP 1000 (±10 % per animal) |
| **Tag** | 2v2 teams. The bracket takes 2–4 teams and bots fill the gaps. | First to 2 rounds | 99 s (R45); the round ends when both fighters on one team are KO'd |

**The night:**
1. **pick** (20 s warm-up from the first READY):
   - Each phone picks an animal with the stick ←/→ and presses READY (any button).
   - The **first human phone that joined** chooses the mode with the stick ↑/↓. The TV shows that choice.
2. The bracket runs. Bot-vs-bot matches are resolved headless by the same sim, as today.
3. **champion** screen (10 s) with awards.
4. Back to **pick**.

**Teams (Tag):**
- Teams are pairs taken in READY order, humans first; bots fill the rest.
- With an odd number of humans, the last human gets a bot partner.

**Round end:**
- KO, or time-out, which goes to the higher HP %.
- An exact tie on time-out goes to **sudden death**: the next clean hit wins.
- Callouts: **PERFECT** (winner at full HP) and **LAST STAND** (see §5.4).

## 3. Controls (phone)

These use existing controller fields only, so the platform doesn't change: `stick`, `layout: "gamepad"`, `buttons` with
`slot` and `mode`, `readout`, and per-player `haptic`.

| Slot | Button | Mode | Does |
|---|---|---|---|
| south | **PUNCH** | tap | Light. Repeated presses make the auto-string L → L → L. |
| east | **HEAVY** | tap | Heavy. The stick picks the variant. |
| west | **SPECIAL** | tap | One of 3 specials. The stick picks it. |
| north | **ULT** | tap | Fires the ult when the meter is full or Last Stand is ready. Otherwise it is ignored. |
| r1 | **BLOCK** | hold | Guard. **BLOCK held + PUNCH = grab.** |

**The stick is screen-relative for movement and opponent-relative for moves.**
- Dead zone 0.35. Directions are 4-way with a 45° split, and up/down need |dy| > 0.6.
- ←/→ walks.
- **Flicking the same way twice within 8 ticks dashes.** Forward = rush; back = back-hop with invulnerable ticks 1–4.
- **↑ jumps**: straight up, or forward/back if dx is past the dead zone at the flick.
- **↓ is a modifier only.** There is no crouch state.

| Stick at press | PUNCH | HEAVY | SPECIAL |
|---|---|---|---|
| neutral / back | jab string | **straight heavy** | **Signature** (per animal, §5.3) |
| toward | jab string | **straight heavy** | **Rush**: lunging strike |
| up | jab string | **uppercut**: anti-air, launches | **Rising**: invulnerable reversal |
| down | jab string | **sweep**: knockdown | **Rush** |
| in the air | air punch | air kick | — |

- **Combos:**
  - PUNCH after a landed or blocked PUNCH continues the string, up to 3 hits.
  - HEAVY or SPECIAL during the string's hit or block window **cancels** into that move. So L, L, H and L, L, S are the two "real combos" (not with a special that needs more than 10 ticks to start: Snaps' DEATH ROLL gets no sure catch, §5.3).
  - An uppercut launch can be followed by up to 3 airborne hits (§5.2).
- **One press is buffered for 8 ticks.** It fires on the first tick the fighter can act.
- **Shove:** pressing BLOCK + toward while in blockstun spends half the ult meter, pushes the attacker 1.5 m away and deals no damage.

**Readout:**
- `tip`: at most 24 characters of game text only, because it is rendered as innerHTML. Examples: "ULT READY!", "LAST STAND!", "TAP TO TAG IN", "GRAB = BLOCK+PUNCH".
- `ult`: 0–100.
- **Never a state field named `hp`**, because the phone buzzes automatically on it.

**Haptics (outcomes only):**

| Outcome | Pattern |
|---|---|
| Land light | `[15]` |
| Land heavy | `[30,20,40]` |
| Blocked | `[10]` |
| Got hit by a heavy | `[45]` |
| Knocked down | `[200,60,200]` |
| Ult hits you | `[80,40,80,40,160]` |
| KO | `[200,80,200,80,200]` |
| Ult ready | `[20,30,20]` |
| Won | `[20,30,20,30,60]` |

**Bench phone (Tag), not on screen:**
- Any button is **TAG IN**.
- The tip reads "TAP TO TAG IN", or the remaining cooldown.

**Crowd phone:** unchanged from docs/33 §8. The stick predicts a side and any button is CHEER.

## 4. Movement and stage (30 Hz ticks, metres)

| Param | Value |
|---|---|
| Stage | x ∈ [−4.5, 4.5]. Walls at the ends bounce knocked-back fighters. |
| Max gap | 5.0 m. Neither fighter can walk farther apart, so the camera framing holds. |
| Pushbox | 0.6 m wide. Fighters can't overlap, and a jump crosses over. |
| Walk | 1.4 m/s forward, 1.1 m/s back (±10 % per animal) |
| Dash | 10 t, 1.5 m. Back-hop: 10 t, 1.2 m, invulnerable on ticks 1–4. |
| Jump | 3 t prejump, 16 t airborne, apex 1.2 m, 2 t landing. Forward/back jumps travel 1.6 m. |
| Facing | Each fighter auto-faces the opponent whenever it is grounded and actionable, so sides switch after a cross-up. |

## 5. Rules

### 5.1 Move table (ticks; reach = metres in front of the pushbox edge)

| Move | Startup | Active | Recovery | Reach | Dmg | Hitstun / blockstun | Hitstop | Notes |
|---|---|---|---|---|---|---|---|---|
| Jab L1 | 3 | 2 | 4 | 0.75 | 30 | 9 / 6 | 3 | |
| Jab L2 | 4 | 2 | 5 | 0.75 | 35 | 10 / 7 | 3 | Only from L1 |
| Ender L3 | 6 | 3 | 16 | 0.9 | 60 | knockback 0.9 m + 14 / 8 | 5 | −11 on block (R37: recovery 10 → 16; was −6) |
| Heavy | 8 | 3 | 12 | 1.0 | 100 | 16 / 9 | 6 | |
| Uppercut (↑H) | 6 | 3 | 14 | 0.7 | 90 | launch / 8 | 6 | Head invulnerable on ticks 1–6; beats jump-ins |
| Sweep (↓H) | 7 | 3 | 14 | 1.1 | 80 | knockdown / 8 | 5 | −8 on block |
| Air punch | 4 | 4 | until landing | 0.7 | 40 | 10 / 7 | 3 | |
| Air kick | 6 | 5 | until landing | 0.9 | 70 | 14 / 8 | 5 | |
| Grab (BLOCK+P) | 4 | 2 | 12 on whiff | 0.7 | 110 | throw | 4 | Unblockable (§5.2) |
| Rush (↓S / →S) | 9 | 4 | 16 | +1.8 travel | 110 | knockback / 9 | 6 | −8 on block |
| Rising (↑S) | 4 | 6 | 18 | 0.8 | 100 | launch / 8 | 6 | Invulnerable on ticks 1–5; very punishable |
| Signature (S) | see §5.3 | | | | | | 6 | |
| Ult | 4 (TV freeze) + 6 | 4 | 20 | 1.4 | 280 | cinematic | 12 | Not scaled |

Each animal varies only speed, reach and HP, within ±10 %. The frame data above is shared, which keeps balance tractable. Exceptions: Silk's cane (docs/37) and the own specials (docs/42), which so far only Snaps has: his three take the place of Signature, Rush and Rising (table in §5.3). The tag-in stays the shared Rush.

### 5.2 Hits, blocks, grabs, combos

**Hits and blocks**
- **A hit lands** when an active hitbox span overlaps the opponent's hurtbox and the opponent isn't invulnerable.
- **Who wins on the same tick:** if both fighters land, the faster startup wins; a tie is a trade, where both get hit.
- **Block** stops every strike: no high/low and no chip, except that ults chip 20 %.
  - Each block costs **guard** (guard max 100). Light −8, heavy and special −20, ult −100.
  - Guard at 0 is a **guard crush**: 30 t open and stunned.
  - Guard regenerates 15 / s while not blocking.
- **Pushback:** every blocked hit pushes the attacker back 0.15 m; if the defender is at the wall, the attacker takes all of it.

**Grabs**
- A grab connects on a target that is **blocking, in blockstun, or in the startup or recovery of a move**.
- A target that is idle or walking, holding nothing, **escapes it ("let go to escape")**: both fighters are pushed 1 m apart with no damage, and a TECH! pop-up shows.
- A grab loses to any strike that is active on the same tick.

**Combos and limits**
- **Strings are true combos (R36):** a string PUNCH, or a HEAVY / SPECIAL cancel, pressed inside a connected L1 / L2's window starts at once (2 t of its startup already run), so L → L → L, L, L → H and L, L → S combo on hit. On block the string runs on to L3 too, and L3 is −11 on block (R37): the defender's first free tick comes 11 t before the attacker's, enough for a grab in reach or a heavy / sweep (longer reach) after the pushback.
- **Damage scaling:** hits 1–2 deal 100 %, hit 3 deals 80 %, and each later hit −10 %, with a floor of 30 %. Ults aren't scaled.
- **Juggle cap:** a launched fighter takes at most 3 more hits. After that they are invulnerable until they land.
- **Hitstun decay:** from the 6th hit of a combo, hitstun is 1 t shorter per hit.
- **Wall bounce:** knockback into a wall bounces the fighter (+8 t hitstun), once per combo.

**Knockdowns**
- A knockdown is 20 t down, then 6 t of invulnerable get-up. There are no hits on a fighter who is down.

### 5.3 Animals

Personalities drive the bots (§6). Signature moves come from one of four archetypes:
- **Projectile:** 12 t startup, flies at 6 m/s, 70 dmg; only one on screen per fighter. A cartoon prop, never a weapon.
- **Spin:** 3 hits × 35, travels 1 m, 10 t startup.
- **Counter:** a 10 t stance. A strike that lands in the stance is reversed for 120 dmg. A whiffed counter leaves 14 t of recovery.
- **Command grab:** 10 t startup, 1.0 m reach, 140 dmg; can be jumped and hit, but not blocked.

| Animal | HP | Walk | Reach | Signature | Ult finisher clip | Bot personality |
|---|---|---|---|---|---|---|
| snaps | 950 | +10 % | 0 | His own three (below) | Butterfly kick (the Mixamo hurricane kick export is broken, §12) | rushdown |
| dart | 900 | +10 % | +10 % | Projectile | Flying kick | zoner |
| riot | 1100 | −10 % | 0 | Command grab | Big uppercut | grappler |
| ringo | 1000 | 0 | 0 | Projectile | Spinning back kick | all-rounder |
| silk | 950 | 0 | +5 % | Counter | Cane flurry, neck hook, crack | counter-puncher |
| christy | 1050 | −5 % | 0 | Spin | Haymaker flurry | brawler |

Silk fights with a walking cane: longer reach, slower and weaker lights, his own move numbers (docs/37).

**Snaps' specials** (docs/42; hit-stop 6 for all three)

| Move | Stick | Startup | Active | Recovery | Reach | Dmg | Hitstun / blockstun | Guard | Notes |
|---|---|---|---|---|---|---|---|---|---|
| TAIL WHIP | neutral / back | 8 | 4 | 15 | 1.2 | 100 | 14 / 9 | 20 | knockback 1.0 m |
| DEATH ROLL | toward / down | 12 | 4 | 18 | 0.7 (+1.4 travel) | 130 | knockdown / — | 0 | Cannot be blocked; the travel ends where it catches |
| GATOR CHOMP | up | 5 | 5 | 15 | 0.8 | 105 | launch / 8 | 20 | Invulnerable on ticks 1–5 |

- **Not blockable** (DEATH ROLL, and Riot's grab special): catches a standing or blocking opponent. It can be jumped over, and any active strike beats it. It catches nobody in the first 6 ticks after a hitstun, else punch, punch, dive would land on the first free tick. The normal grab has no such rule.
- After two landed punches TAIL WHIP and GATOR CHOMP are sure hits; DEATH ROLL misses.

### 5.4 Ult meter and Last Stand

**Meter (0–1000)**
- Deal *d* damage: meter + 0.6 *d*. Take *d* damage: meter + 0.4 *d*.
- Blocked hits give the defender + 0.2 × raw damage and the attacker nothing, so mashing into block builds nothing.
- The meter carries over between rounds. In Tag it is **shared by the team**.

**Ult**
- Needs a full meter, or a Last Stand charge.
- On hit, the **cinematic** runs: the sim locks both fighters for 75 t (2.5 s). The TV plays the scripted sequence: flurry, finisher clip, POW. Then damage lands and the victim is knocked down.
- On block, it chips 20 %, crushes guard, and leaves the attacker −20.

**Last Stand**
- When a fighter first drops to **25 % HP or less**, they get **one free ult per match**.
- Ready is signalled by a phone buzz, the "LAST STAND!" tip, and a red HP bar on the TV.

### 5.5 Tag (2v2)

**The active fighter and the bench**
- Each team has one active fighter; the other is on the bench.
- The **bench phone** taps any button to tag in.
- A tag is allowed when the active fighter isn't in hitstun, blockstun, knockdown or an ult, and 4 s have passed since the team's last tag.
- **How a tag plays out:** the partner jumps in from the team's edge of the screen with a free Rush (§5.1). The outgoing fighter hops out over 10 t, invulnerable while leaving.

**Health and KO**
- **Red health:** 50 % of the damage a fighter takes is "red" and can be recovered. While benched, red health regenerates at 10 HP/s (R43).
- When the active fighter is KO'd, the partner enters automatically after 30 t.
- The round ends when both fighters on a team are KO'd.

**Bots**
- A bot partner tags in when its active teammate is under 30 % HP and the tag is allowed, at most once per round per team (R43).

## 6. Bots

Bots use **the same pipeline as phones**: buffered presses, block holds and the stick.
- **What they see:** a view **4 t old**, plus a **reaction delay** before reacting to something new.
- **Difficulty:**

| Level | Reaction delay | Block chance | Anti-air | Punishes enders | Jump-spam answer (R39) |
|---|---|---|---|---|---|
| Easy | 15 t | 35 % | 10 % | never | guard from 1.8 m, punish 25 % |
| Normal (default) | 10 t | 60 % | 35 % | 30 % | guard from 2.6 m, punish 100 % |
| Hard (bracket final) | 7 t | 80 % | 60 % | 70 % | guard from 2.6 m, punish 100 % |

- **No input reading.** A held BLOCK is not in the bot's view (R42); it sees blockstun / crushed and the guard bar. A bot may react to an opponent's move only once its startup tick is on the view.
- **Decisions** come from a per-range utility table (far / mid / close / defending / waking up), sampled every 3–6 t. The table is weighted by the animal's personality (§5.3).
- **Blocked strings (R37):** a bot counts the hits it blocks in one blockstun stretch (its own guard drops, on its own view). After 3, it rolls its level's punish chance once and, on a pass, holds a punish press so it fires on its first free tick: a grab when the attacker stands in grab reach, else the heavy (or the sweep past the heavy's reach). It reads only its own state and the attacker's position, never his move.
- **Jump habit (R37):** a jump-in lands before any reaction (14 t), so a bot that has *seen* 3 jumps within 4 s (on its reaction-delayed view) treats the opponent as a jumper: its pre-emptive guard reaches the level's range (Easy 1.8 m, Normal / Hard 2.6 m; 1.5 m otherwise), and one blocked hit is enough to roll the level's jump-spam punish chance (Easy 25 %, Normal / Hard 100 %; R39) for a held punish (the uppercut in reach, else heavy / sweep).
- **Specials:** a bot reads each special's range (reach + travel) and use from its move table: it walks closer before a dive or a swing that would fall short, weighs a special that cannot be blocked like a grab, and counts a special that is 6 or more ticks behind on block as one to punish. Snaps' bot often follows two landed punches with TAIL WHIP or GATOR CHOMP.
- **Rubber-band:** a bot leading by more than 40 % HP has 15 percentage points less block chance.

## 7. Screen

- **Engine:** the same stack as now: three.js r186 vendored in the game, the Comic look, crew skins, and the byte-identical copies `comic.js`, `comic-glsl.js`, `crew-glsl.js` and `spring.js`. A WebGL failure shows "3D not available".
- **Stage:** the existing night arena with **the near-side fence removed**. The back fence, crowd and lights stay. Fence walls at x = ±4.5 are the bounce walls. Budget: at most 120 draw calls.
- **Camera:** side-on 2.5D.
  - It tracks the midpoint and zooms with the gap: FOV-driven, framing a 5 m gap. It rises slightly with jumps.
  - Ult: a scripted cut (close-up, orbit, impact) for 2.5 s, then back to side-on.
  - KO: a 6 t freeze, then 0.25× slow-mo for 1.5 s with a zoom-punch. The KO replay ring buffer from docs/33 stays.
- **Juice:**
  - Hitstop is shared by both fighters; the victim shakes ±0.03 m.
  - Heavies flash white for 1 t, and only heavies and above shake the screen.
  - Hit bursts (docs/42 §7): a light hit is a small star without a word (0.25×); heavy, special and grab a POW at 0.5×, for 0.3 s, beside the head of the one hit and away from the attacker. The finisher's POW is 140 units, above him on the same side.
  - Pop-ups: COMBO ×N, TECH!, COUNTER!, GUARD CRUSH, LAST STAND!, WALL!
  - Synthesized hits and calls; recorded fight music, ring bell and crowd (`screen/music.js`, CC0, rows in CREDITS). The music drops during a finisher and is back at the blow. No voice or announcer.
- **HUD (2D):**
  - Arcade top bars: health with a red recoverable part, name, animal, round pips, and the timer in the middle.
  - The ult meter at the bottom pulses when full.
  - Guard shows as a thin bar under health.
  - Text callouts take at least 4 % of screen height: "ROUND 1", "FIGHT!", "KO!", "TIME!", "PERFECT".
  - Tag: the partner's portrait and health sit under the active fighter's bar.
  - The bracket card shows between matches.
- **Removed:** the navigator and submission arcs, the momentum meter, the stamina bar, the face/torso degradation icons, and the clinch, ground and sub prompts.

### 7.1 Clips

**Kept from `anims.glb`:** stance and idle, steps, jab, cross, hooks, uppercuts, kicks, blocks, hit reactions, knockdown, KO,
get-up, throw pair, taunts, win and lose.

**New Mixamo exports.** These come through the signed-in Mixamo browser pane into `~/hearth-mixamo/fight/`, retargeted by the existing
pipeline:

| Purpose | Clips |
|---|---|
| Movement | jump up, jump fall and land, dash forward |
| Air attacks | jump punch or kick |
| Launch | launched-in-air reaction and fall |
| Specials | hurricane kick, flying kick, spinning back kick, flying knee (known product ids in `mixamo-clips.md`), a throw (for the projectile) |
| Tag | run in, back-hop out |

Gaps are filled with original bpy poses: counter stance, air-hit pose, wall splat.

**Budgets stay:** `anims.glb` ≤ 1.5 MiB, `show.glb` ≤ 400 KB, `poses.glb` ≤ 300 KB.

Raw FBX files never go in the repo. CREDITS rows go in their own infra PR, merged first.

## 8. Sim modules (pure, tested first)

| File | Role |
|---|---|
| `moves.js` | Frame table (§5.1), the stick→direction mapping, move picking |
| `cast.js` | Per-animal stats, signature, ult clip, personality (§5.3) |
| `fighter.js` | State machine (idle, walk, dash, prejump, air, attack phases, hitstun, blockstun, knockdown, getup, grabbed, ult, crushed), input buffer, string and cancel rules, physics on the line |
| `hit.js` | Hitbox and hurtbox spans, resolve (hit / block / grab / tech / trade / counter), damage scaling, juggle cap, hitstun decay, pushback, wall bounce, guard |
| `projectile.js` | Signature projectiles |
| `meter.js` | Ult meter, Last Stand, Shove cost |
| `round.js` | Clock, KO, time-out, sudden death, PERFECT, rounds and match winner |
| `tag.js` | Teams, active/bench, tag requests and cooldown, red health, auto-swap on KO |
| `ai.js` | Bots (§6) |
| `bracket.js` | Kept; entrants may be teams |
| `crowd.js` | Kept |
| `server.js` | Contract wiring and the night |

**Deleted:** `clinch.js`, `takedown.js`, `ground.js`, `sub.js`, `momentum.js`, `stamina.js`, `damage.js`, `bout.js` and their tests.

**State (`getState()`):**
- `phase` (`waiting | pick | match | over | champion`)
- `mode` (`duel | tag`)
- `stage {half, gap}`
- `match {round, clock, wins {a,b}, toWin, phase (intro | fight | ko | timeup | between), result, sudden}`
- `fighters[] {id, char, side, team, x, y, facing, state, move, mt, hpPct, red, guard, ult, lastStand, combo, active, out}`
  - Health is sent as `hpPct` (0–100); there is never an `hp` field.
- `projectiles[] {x, y, dir, owner}`
- `players[] {id, name (12), tip (24), ult, role (fighter | bench | crowd), pred, haptic}`
- `pick {mode, chooser, picks}`
- `bracket`
- `crowd`

**Events** (each one mapped in `sfx.js` or listed in its `SILENT` set): hit, block, grab, tech, trade, counter, launch, wall, knockdown,
guardCrush, shove, special, projectile, ultStart, ultHit, ultBlock, lastStand, tag, ko, round, fight, timeup, perfect, sudden, combo,
finish.

## 9. Balance gate (`test/balance.test.js`, seeded, N = 300 matches)

| Check | Pass |
|---|---|
| Mirror match (same animal, Normal vs Normal) | 45–55 % |
| Each animal pair (Normal) | 40–60 % |
| Scripted PUNCH masher vs Normal bot | masher wins ≤ 30 % |
| Scripted turtle (BLOCK only) vs Normal bot | turtle wins ≤ 10 % |
| Scripted jump-spam vs Normal bot | wins ≤ 30 % |
| Rounds ending by KO | ≥ 70 % |
| Median round length | 20–40 s |
| 4 t (≈130 ms) of extra lag on one side | costs ≤ 10 points of win rate |
| Rounds won by the fighter who first hit Last Stand | 10–30 % (comebacks happen, but aren't the norm) |

## 10. Rollout

Everything is built on one branch, `game/fight/arcade`, in its own worktree.

**PRs**
- One infra PR first: the CREDITS rows for the new clips.
- Then the game PR, merged with a squash once `npm run ci` is green.
- Tag `archive/cage-night` on the current main before anything is deleted.
- The main checkout keeps working Cage Night until the merge, so the owner can still play.

## 11. Risks

| Risk | Mitigation |
|---|---|
| Phone lag makes it feel mushy | 8 t buffer; strings fire without needing a confirm; the 4 t lag check in the balance gate; play-test early on the debug2d screen |
| Mixamo has no good jump or air clips | bpy poses (§7.1); jumps are short and the camera hides a lot |
| Tag doubles the HUD and screen work | Tag is built after Duel works end to end, so it can be dropped without breaking Duel |
| Mashing ends up optimal | Balance-gate check; ender −11; grabs; bots punish a blocked string |

## 12. As built (2026-11-14)

Built on `game/fight/arcade` by subagent-driven development (Sonnet implementers, Sonnet task reviews, Opus for the
balance fix and the final review). Ledger copy: `~/hearth-art/fight/plans/bonk-brawl-ledger.md`. Playable snapshots went
out on `play/bonk-brawl` for the owner while the release finished.

**What differs from the spec text above (all logged as rulings in the ledger):**

- **True combos (R36):** a string hit or a HEAVY / SPECIAL cancel pressed inside the cancel window starts at once
  (interrupting recovery), with 2 startup ticks already run (`CANCEL_HEAD`, R38). L1→L2→L3, L,L→H and L,L→S combo on hit.
- **Balance after true combos (R37):** L3 recovery 10 → 16, so the ender is −11 on block. Bots punish a blocked string
  (grab in reach, else heavy, else sweep) and answer jump habits (guard early, punish after one blocked hit); per level
  (R39): Easy 1.8 m / 25 %, Normal and Hard 2.6 m / 100 %.
- **Ult press is buffered** for 8 ticks and beats a mashed normal that started the same tick (R27).
- **Prejump cancel (R10):** HEAVY or SPECIAL pressed during the 3-tick prejump turns the jump into UP or the upward special.
- **Projectiles fly at 0.6 m** so a jump clears them (R16). Grabs never hit airborne targets; the command grab has no tech (R14).
- **Double KO** is a draw round (R21). Time-out ties use an epsilon; sudden death ends on the next clean (non-trade) hit.
- **Meter** counts the damage actually dealt after scaling (R22). Ult damage lands at the hit; the screen hides the
  drop until the 75-tick cinematic ends (R23); KO!, PERFECT and a same-tick COMBO wait for the cinematic too (R28).
- **State additions:** `fighters[].hitOn` (attack frames; `active` is the on-screen Tag fighter, R30) and
  `freeze {n, of, kind}` (hit-stop / ult flash / cinematic, so the screen keys the cinematic on state).
- **Clips:** `stripY` removes the hips' vertical travel from airborne clips so the screen lifts the actor by `y`
  (R32, fixed to the right axis in R35). The Mixamo hurricane kick exports with only the hips animated (even when not
  in place), so snaps' ult finisher is the butterfly kick (R34). The walk-out is dropped: the 2 s "ROUND n / FIGHT!" intro replaces it.
- **Final-review fixes:** a blocked ult crushes the guard but leaves the attacker −20 (R41); a held BLOCK is hidden from bots, who now guess grab-or-tech (R42, R46); bot partners rescue-tag once per round, bench regen 10 HP/s and Tag rounds are 99 s (R43, R45 — at 60 s almost no Tag round ended by KO); quickSim's cap scales with toWin (R44); BLOCK + PUNCH in the air is an air punch.
- **Tag:** an auto-in after a KO counts as the team's last tag (R31). A benched phone's held stick is recorded (no flicks) and drives its fighter from the tag-in; the outgoing
  fighter's projectile vanishes on tag-out.

**Balance gate (N = 300, seed 1):** mirrors 48–55 %, pairs 41.0–57.0 %, masher 23.3 %, turtle 0 %, jumper 27.7 %, the lagged side 54.5 %, KO rounds 88.6 %, median round 33.3 s, Last Stand comebacks 16.7 %. Held-out seeds 9000 / 20000 miss only on mirrors (55.3–56.3 %).

**Open after the owner's play-test:**
- Real phones over Wi-Fi and the feel of the 8-tick buffer, dash flicks and the prejump cancel.
- Whether mashing still feels too strong against humans (bots are tuned; people are not bots).
- Tag round length: 99 s (R45) vs. 60 s with lower Tag HP (≈ 72 % KO rounds) — owner's call.
- The lagged side winning more than half in the gate (one-sided band, not investigated).
- Frame rate on the GTX 1060 PC; the sounds, by ear.
- Minor screen items: the throw pair plays a short, sped-up slice of the Mixamo clips; `FT_Launched` leans 0.34 m.
