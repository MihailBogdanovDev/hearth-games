# Bonk Brawl

Arcade fighter (docs/34). Two cartoon animals fight on the big screen along a 2D line (walk, dash, jump); each is played from a phone.
1-8 phones: a knockout bracket of Duels or Tag teams, bots fill the gaps, spare phones predict and cheer. Comic POW bursts, no blood.
`npm start`, pick Bonk Brawl. The full gate is `npm run ci`.

## Playing

**Phones.** The stick is screen-relative: left / right walks; flick it twice the same way to dash, flick up to jump. It also picks the variant when you press.

| Control | Slot | Does |
|---|---|---|
| PUNCH | south | tap a string (L1, L2, L3); BLOCK + PUNCH = grab |
| HEAVY | east | neutral / toward = straight, up = uppercut, down = sweep |
| SPECIAL | west | neutral / back = the animal's signature, toward / down = rush, up = rising |
| ULT | north | finisher, needs a full meter or Last Stand |
| BLOCK | r1 | hold to guard (the only hold) |

Tag: a benched phone presses any button to TAG IN. On the pick screen the first phone toggles Duel / Tag with stick up / down.
Anyone not fighting is in the crowd: the stick picks a corner (your prediction), any button cheers.

## The animals

Signature (SPECIAL, neutral) and ult finisher; all stats in `cast.js`.

| Animal | Signature | Ult | Style |
|---|---|---|---|
| snaps | spin | Butterfly Kick | rushdown |
| dart | projectile | flying kick | zoner |
| riot | command grab | big uppercut | grappler |
| ringo | projectile | spinning back kick | all-rounder |
| silk | counter | flying knee | counter |
| christy | spin | haymaker flurry | brawler |

## Modes and format

- **Duel:** first to 2 rounds of 45 s; the bracket final is first to 3. A time-out tie goes to sudden death: the next clean hit wins the round.
- **Tag (2v2):** rounds of 99 s, one meter per team; a round ends when both fighters of a team are KO'd.
- The ult meter fills as you deal and take damage; Last Stand (first drop to 25 % HP) gives one free ult per match. Hit-stop on every hit; the ult cinematic plays when an ult connects (a blocked ult chips 20 %, crushes the guard and leaves the attacker -20).

## URL flags (screen)

- `?debug=1`: the 2D play-test view, hit and hurt boxes.
- `?perf=1`: frame time stats on `window.__brawlPerf` and a small readout (`?probe=1` exposes `window.__brawlState`).
- `?look=plain`: no Comic post pass (nothing from `comic.js` loads).
- `?nohud=1`: the 3D view alone, no HUD.

## Testing

- `npm test -- fight`: the module tests.
- `BALANCE_N=300 node --test games/fight/test/balance.test.js`: the balance gate (bot vs bot, every pair 40-60 %).
- `npm run ci`: lint, asset-check, typecheck, tests, scope guard.

## Rebuilding assets

- `node games/fight/tools/build-anims.js` writes `assets/anims.glb`, `show.glb`, `poses.glb`, `clips.json`. The raw Mixamo FBX set
  lives outside the repo (`~/hearth-mixamo/fight`, or `--fbx <dir>` / `$HEARTH_MIXAMO`) and is never committed. Needs Blender;
  `--only poses` rebuilds just the original pose clips (no FBX).
- `node games/fight/tools/build-crew3d.js [skinsDir]` copies the six crew skins + `celebrate.glb` from the racer into `assets/crew3d`.
- `assets/thumb.png` (640x400) is a capture of the screen with `?nohud=1`; the CREDITS row lives in `CREDITS.md`.
