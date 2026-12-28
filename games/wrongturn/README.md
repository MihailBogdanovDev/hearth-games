# Wrong Turn

A race with forks, where last place secretly traps one road. This is the rough grey version, made to find out if it is
fun. Full design: `docs/41-wrong-turn.md`.

## Start it

```bash
PORT=5261 npm start
```

1. On the Mac, open `http://localhost:5261`.
2. Friends join the same Wi-Fi and scan the code on the screen.
3. Each one picks a character. Pick **Snaps** (home: Sewer) or **Dart** (home: Rooftops) to try the home road.
4. On the first phone, press START under **Wrong Turn**. It needs 2 players. Alone, add a bot first.
5. Everyone presses **DRIFT** to say "ready".

- Someone idle? The TV names who has not pressed DRIFT. If they are gone, press LOBBY and remove them.
- A phone dropped out while braking? Tap **BRAKE** once.

## Play

- Gas is automatic. Stick steers. DRIFT and BRAKE as in Sofa Speedway.
- At each fork, steer left or right.
- If you are last, tap **TRAP ◀** (left road) or **TRAP ▶** (right road) before the fork. The first tap counts.
- You do not have to stop steering. You have a few seconds.
- The TV says who is setting a trap, never which road. A sharp eye may find a small clue.

A race takes about 2 and a half minutes.

## Next (the owner's notes after the first play-test, 2026-12-28)

- Remove the blinking clue on a trapped road.
- Show last place how much time is left to set the trap (a timer bar).
- A small map that shows who is where, so last place sees who is in the lead.
- Then: map design (the owner starts this one).

## Missing on purpose

- Only two roads, Sewer and Rooftops. The other four come later.
- Plain grey roads, no scenery, no sound, no items.
- Only Snaps and Dart have a home road, and it is just a bit of extra speed.
- No tilt steering for now. The TILT button lay over the trap line.
- At most 4 karts. With more people, a fifth phone watches and drives in the next race; seats go round.
- Both TRAP buttons are always there. They work only when you are last.

## After a few races (at least 3 people, 5 races)

1. Did you talk, lie or shout before the forks?
2. Did you think about who you were up against, or did you just guess?
3. Was being last fun?
4. Did you want another race?
