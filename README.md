# Tetris² — Tower Wizards

Competitive physics tower-building with tetrominoes and magic, in the spirit of
*Tricky Towers*, with an NES Tetris look. Web game and installable PWA, playable
on desktop (keyboard) and mobile (on-screen buttons), solo, against bots or online.

The full game design lives in [`tetris2.md`](tetris2.md) (Spanish).

## Features

- **Physics** with [planck.js](https://piqnt.com/planck.js/): pieces never clear
  lines; towers slide, tilt and collapse.
- **Modes**
  - **Race**: reach the goal line (20 blocks). Above it no new pieces appear and a
    3-2-1 countdown starts; the tower must hold for 3 s to win.
  - **Survival**: 3 lives, every lost block costs one, fall speed rises every 30 s.
    Last player standing wins.
  - **Classic**: plain grid Tetris, no physics and no magic. A 10x20 well, the same
    seeded piece order for every player, wall kicks, soft drop and line clears.
    NES scoring: 1/2/3/4 lines = 40/100/300/1200 x (level + 1); the level rises
    every 10 lines and gravity speeds up with it. End condition chosen in the
    setup (or by the host online): **Until the top** (default — each game ends when
    that player tops out, the match when everyone did) or **By time** (2, 3 or
    5 min — a game ends when the time runs out or the player tops out). Most
    points wins; rival tiles and the ranking show the points.
- **Magic**: every 7 landed pieces you get an offer — one light spell for your tower
  and one dark spell against the rival with the tallest tower (two light spells
  when playing solo).
  - Light: Petrify, Ivy, Tower Piece, Extra Life, Undo.
  - Dark: Large, Mystery, Slow Down, Fast Brick, Ice Brick, Auto Rotate, No Rotate,
    Bubble, Ghosts, Mist, Grass, plus the Super and Super Duper combos.
- **Rivals**: 0–3 local bots, or online rooms for up to 4 players over WebSocket.
- **NES pixel-art look** (Press Start 2P font bundled), Spanish and English UI.
- **Retro sound effects** synthesized live with the Web Audio API (no audio files):
  move, rotate, soft drop, landing, lost piece, magic ready / cast / cast on you,
  extra life, life lost, eliminated, race countdown and goal, puzzle turn finished,
  match win / lose. Audio starts after the first click, tap or key press (browser
  autoplay policy) and stays silent where Web Audio is unavailable.
  **Sound: ON/OFF** toggle in the main menu and in the pause overlay; the choice
  is saved in `localStorage` (`tetris2.muted`).
- **PWA**: installable, plays offline against bots after the first visit
  (production build only).

## Requirements

- Node.js 20 or newer

## Getting started

```bash
npm install
npm run dev        # http://localhost:5173 — client + online rooms in one process
```

Open the printed *Network* URL on a phone in the same Wi-Fi network to try touch
controls. For an online match open the game in two tabs or devices: one player
chooses **Online → Create room**, the other joins with the 4-letter code.

### Production

```bash
npm run build      # builds the client into dist/
npm start          # serves dist/ and the /ws rooms on PORT (default 3000)
```

The service worker (offline play, install prompt) is registered only in the
production build.

### Deploy

Every push to `main` runs [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml):
tests → Docker image on GHCR → the VPS updates `/opt/tetris2` (compose project
`tetris2`, host port **8081**) → the workflow checks that the game answers.
It never touches the other projects on the server. Repository secrets:
`VPS_HOST` and `VPS_SSH_KEY` (key of the server's `deploy` user, only for this repo).
Rollback: on the server, `cd /opt/tetris2` and run
`IMAGEN=<value of IMAGEN_PREVIOUS in .env> docker compose -f compose.prod.yaml up -d`.

Public URL: **https://tetris2.manuelcanello.dev**. DNS: an `A` record
`tetris2` → the VPS in Cloudflare (DNS only, no proxy). HTTPS comes from the
Caddy of the `origen2306` project, which owns ports 80/443 for every site on the
server: its `/opt/origen2306/deploy/Caddyfile` has a `tetris2.manuelcanello.dev`
block that proxies to `tetris2:3000` over the `origen2306_default` network.
If that Caddyfile is ever replaced, keep that block or the domain goes down.
The deploy needs that network: if origen2306 is ever removed, run
`docker network create origen2306_default` before deploying (otherwise
`compose up` stops with "network ... declared as external, but could not be found").

### Scripts

| Script | What it does |
|---|---|
| `npm run dev` | Vite dev server with the WebSocket rooms attached |
| `npm run build` | Production build into `dist/` |
| `npm start` | Production server (`server/index.js`) |
| `npm test` | Unit and integration tests (Vitest) |
| `node scripts/make-icons.js` | Regenerates the pixel-art PWA icons |

## Controls

| Action | Keyboard | Touch |
|---|---|---|
| Move | ← → or A D | ◀ ▶ buttons |
| Rotate | ↑, W or X (Z counter-clockwise) | ⟳ button |
| Drop faster | ↓ or S | ▼ button (hold) |
| Light / dark magic | 1 / 2 (or Q / E) | tap the card |
| Pause | Esc or P | pause button |
| Mute / unmute | **Sound** button (menu or pause) | same |

## Architecture

```
client/            Vanilla JS front end (Vite root)
  src/game/        board.js (planck world per player), match.js (modes, magic,
                   bots, online hooks), spells.js, bot.js, pieces.js,
                   classic.js + classicBot.js (grid Tetris mode and its bot)
  src/render/      NES-style canvas renderer and procedural pixel assets
  src/ui/          game screen (HUD, rival panels, magic cards, results)
  src/online.js    lobby + online session; src/net.js WebSocket client
  src/audio.js     Web Audio synth, event -> sound mapping, mute toggle
  public/          PWA manifest, service worker, icons
server/            Node HTTP server + ws rooms (rooms.js is transport-agnostic)
shared/            protocol (message validation) and seeded RNG used by both sides
test/              Vitest suites
odd/tasks/         feature specification and task log
```

Online model: each client simulates its own tower (planck is not deterministic
across devices). The server relays tower snapshots, spells and results, validates
every message, rate-limits state and spells, and decides who wins. A shared seed
gives every player the same piece sequence.
