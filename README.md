# 🌃 Back Alley Arcade

**Couch party games where every phone is the controller.**

### ▶️ Play now: [backalleyarcade.com](https://backalleyarcade.com)

Open it on a laptop or TV, press **Start a room**, and join with your phones. Nothing to install.

<img src="media/lobby.jpg" width="100%" alt="The lobby: a 3D back alley with an arcade, the room code on its sign">

No console, no gamepads. Your computer is the big screen (plug it into the TV if you like), and your
friends scan a QR code with their phones. Their phone becomes the controller: no app to install, up to
8 players, on the couch or online.

<p>
<img src="media/couch-cup.jpg" width="32%" alt="Couch Cup: comic-style street football">
<img src="media/sofa-speedway.jpg" width="32%" alt="Sofa Speedway: split-screen kart racing">
<img src="media/bonk-brawl.jpg" width="32%" alt="Bonk Brawl: arcade fighter">
</p>

> **Heavy work in progress.** Everything here is still being built and changes often. It's playable and fun,
> but expect rough edges, bugs and unfinished parts. Bugs and ideas are very welcome, see [Feedback](#feedback).

## The games

| Game | What it is | Players |
|---|---|---|
| ⚽ **Couch Cup** | 3v3 street football in a neon cage. Dribble, pass, shoot, slide tackle, do tricks, with live commentary | 2–4, bots fill the teams |
| 🏎️ **Sofa Speedway** (coming soon) | Kart racing on 4 tracks with drifts, boost pads, ramps and item boxes | 1–8, bots fill the grid |
| 🥊 **Bonk Brawl** | Arcade fighter. Punch, heavy, special and ult moves, combos, a super with a cinematic, Duel bracket or 2v2 Tag | 1–8, bots as opponents |
| 🚧 **Wrong Turn** (coming soon) | A race with forks: pick your road, while last place secretly traps one. A first rough version | 2–8, bots can join |

*Coming soon* games are on the shelf but cannot be started yet. To try them while you work on the code: `HEARTH_ALL_GAMES=1 npm start`.

Every game has the same cast of six: Snaps the crocodile, Dart the frog, Riot the hyena, Ringo the
monkey, Silk the snake and Christy the weasel.

<img src="media/cast.jpg" width="60%" alt="The cast: Snaps, Dart, Riot, Ringo, Silk and Christy">

## Run it yourself

You don't need this to play, the [website](https://backalleyarcade.com) is enough. It's for playing without
internet, or for changing the games.

### What you need

- **A computer** (Mac, Windows or Linux) to be the big screen.
- **[Node.js](https://nodejs.org) 22 or newer** installed on it (the free "LTS" download is fine).
- **Phones** with any modern browser, on the **same Wi-Fi** as the computer. For friends in other
  places, see [Play online](#play-online).

### Install (once)

1. Download this repo: the green **Code** button → **Download ZIP**, then unzip it. Or with git:
   `git clone https://github.com/MihailBogdanovDev/hearth-games.git`
2. Open a terminal in the folder and run:

   ```bash
   npm ci
   ```

   On a Mac, don't put the folder in Desktop, Documents or Downloads: macOS can block the game from
   reading its files there. Your home folder is fine.

### Play

1. Start it:

   ```bash
   npm start
   ```

2. On the computer, open **http://localhost:5252** in a browser and make it fullscreen. You'll see a room
   code, a QR code and the game shelf.
3. Everyone scans the QR code with their phone camera, types a name and joins. Not enough people? Tap
   **Add bot**.
4. Pick a game from the shelf (the first phone to join is the host and can pick too). Every phone turns
   into that game's controller. When a game ends, everyone goes back to the lobby to pick the next one.

**Tip:** the lobby can show a second QR code that joins phones to your Wi-Fi. Click **Wi-Fi QR** on the
big screen to set it up.

## Controls

Each phone shows a stick on the left and buttons on the right. They change per game:

| Game | Stick | Buttons |
|---|---|---|
| Couch Cup | Run | **Pass** · **Shoot** (hold for power) · **Tackle** · **Trick** · **Switch** player |
| Sofa Speedway | Steer | **Drift** (hold for a mini-turbo) · **Item** · **Brake** · **Cam** |
| Wrong Turn | Steer, and pick a road at each fork | **Drift** · **Brake** · **Trap ◀ / ▶** when you're last |
| Bonk Brawl | Move, flick to dash or jump | **Punch** · **Heavy** · **Special** · **Ult** · hold **Block** |

## Play online

Friends don't have to be in the same room. On the website every room is online already: send them the room's
link or code. If you run it yourself, on the big screen press **🌍 Play online**. It shows a link,
a QR code and a code. Send them to your friends, and they join from their phones like everyone else.

Remote friends can't see your TV: send them the **watch link** from the lobby, to open on a computer while
their phone is the controller. Players who aren't in the room have a little more input lag.

## Troubleshooting

- **A phone can't join:** check it's on the same Wi-Fi as the computer, not mobile data. Guest Wi-Fi
  networks often block devices from seeing each other, so use the main network.
- **Firewall pop-up on the first start:** allow it on private networks, or phones can't connect.
- **Port 5252 is already taken:** start on another port and open `http://localhost:7777` instead.
  Mac/Linux: `PORT=7777 npm start`. Windows (PowerShell): `$env:PORT=7777; npm start`.

## Feedback

Just playing? Use the [feedback page](https://backalleyarcade.com/feedback), no account needed. For code, open an issue here.

Found a bug or have an idea to make a game more fun? Open an
[issue](https://github.com/MihailBogdanovDev/hearth-games/issues). I'm keeping a devlog and update the
game semi-regularly.

## How it was made

Back Alley Arcade (it was called Hearth at first) was **vibe coded**: built with AI coding agents (Claude Opus plans and reviews, Claude Sonnet
agents write the code) while I play-tested and made the calls. It started because our PlayStation broke.
The characters are built by Blender scripts that Claude wrote.

Want to change a game or add your own? Start with [CONTRIBUTING.md](CONTRIBUTING.md). The developer
docs are in [`docs/`](docs/README.md).

## License

Code and original art: [MIT](LICENSE). Third-party assets keep their own licenses, listed per file in
[CREDITS.md](CREDITS.md). The Mixamo animation data may only be used as part of this game, and the
football commentary voice is non-commercial (see [LICENSE](LICENSE)).
