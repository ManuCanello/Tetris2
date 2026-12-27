# Feature: tetris2 game (v1)

Web + PWA physics tower-building game (Tricky-Towers style) defined in `tetris2.md`.
Stack decided with the user: vanilla JS front built by Vite, Node + `ws` server, planck.js physics, pixel-art canvas, es/en i18n.

## Specs

- S1: "un front simple con js vanilla"
- S2: "Para las fisicas del juego planeo usar planck js"
- S3: "El juego debera ser web y pwa"
- S4: "Se podra jugar tanto en pc como mobile"
- S5: "El objetivo del juego se encuentra en el punto md de la carpeta" — `tetris2.md`. v1 scope (user answer "Núcleo + hechizos + online": "7 tetrominós con Planck, Race y Survival", "magia blanca/oscura y 1-3 rivales bot en pantalla", "salas online por WebSocket"):
  - S5.1 seven tetrominoes I O T L J S Z; move horizontally, rotate, adjust before drop (§3.1); pieces never clear lines.
  - S5.2 physics: gravity, mass, friction, collisions; towers slide, tilt and collapse (§3.2).
  - S5.3 Race (§2.1): first to reach the goal line wins; lost blocks lose progress.
  - S5.4 Survival (§2.2): limit line that must not be exceeded, lost blocks penalize, limited lives, last survivor / longest time wins.
  - S5.5 Spells (§4): each magic opportunity offers light and dark alternatives; player picks one. Light: Petrify, Ivy, Tower Piece, Auto Build (5 stone pieces auto-placed), Extra Life (heart, max 3), Undo. Dark: Large, Mystery, Slow Down, Fast Brick (5), Ice Brick (4), Auto Rotate, No Rotate, Bubble, Ghosts, Mist, Grass, plus Super and Super Duper combos (§4.3).
  - S5.6 1-3 bot rivals on screen.
  - S5.7 online rooms over WebSocket, up to 4 players, Race and Survival (§5.2).
- S6: server stack — user answer "Node + Vite + ws (recomendado)" (replaces "Pense usar next js para el server").
- S7: visual style — user answer "estilo pixel art".
- S8: UI language — user answer "Ambos (i18n)" (Spanish and English with selector).

Out of v1 scope (not requested for the first delivery): Puzzle, Wizard Trials (50), tournaments, cosmetics/DLC, same-device local multiplayer.

## Tasks

- [x] T1 (S1, S6) Scaffold: Vite client root, Node server, vitest — inline — commit a2c309a
- [x] T2 (S2, S5.1, S5.2) Physics core: pieces, planck board, active piece control, landing, height, lost blocks — inline — commit: T2 commit (test/core.test.js 9 passed)
- [x] T3 (S1, S4, S7, S8) Pixel-art renderer, keyboard + touch input, HUD, menus, i18n — inline — browser-checked (menu, game view, rivals)
- [x] T4 (S5.3, S5.4) Mode rules in Match (Race, Survival) — worker — surfaces: client/src/game/match.js, test/match.test.js
- [x] T5 (S5.5) Spell engine: client/src/game/spells.js + Board hooks — worker — surfaces: client/src/game/spells.js, client/src/game/board.js, test/spells.test.js
- [x] T6 (S5.6) Bot AI module — worker — surfaces: client/src/game/bot.js, test/bot.test.js
- [x] T7 (S5.7, S6) Online server: rooms + protocol over ws — worker — surfaces: server/**, shared/protocol.js, test/server.test.js
- [x] T8 (S3) PWA: manifest, generated pixel icons, service worker, registration module — worker — surfaces: client/public/**, client/src/pwa.js, scripts/**, test/pwa.test.js
- [ ] T9 (S5.5, S5.6, S5.7) Integration: magic offers + bots + online client in Match/UI (parent, after T4-T8)

Delivery strategy: ask-on-risk. Forecast > 400 authored lines; slice boundaries are recorded per commit.

## Log

- L1 (user, verbatim): "quiero crear el jugo. Pense usar next js para el server, y un front simple con js vanilla. Para las fisicas del juego planeo usar planck js. El objetivo del juego se encuentra en el punto md de la carpeta. El juego debera ser web y pwa. Se podra jugar tanto en pc como mobile"
- L2 (decisions, ask_user_question): Alcance v1 = "Núcleo + hechizos + online"; Server = "Node + Vite + ws (recomendado)"; Visual = "estilo pixel art"; Idioma UI = "Ambos (i18n)".
- L3: Online model chosen by the parent: each client simulates its own tower (planck is not cross-device deterministic); server relays snapshots, spells and results; shared seed gives every player the same piece sequence.
- L4 (parent design notes for T4-T9, binding for workers):
  - Board API (client/src/game/board.js, T2): `new Board({seed, platformWidth, fallSpeed})`, `step(dt)`, `move(dir)`, `rotate(dir)`, `setSoftDrop(on)`, `canPlace(piece,pos,angle)`, `getTowerHeight()`, `isSettled()`, `snapshot()`, `removePiece(p, reason)`, `reshapeActive({cells,scale,color})`, events via `on(evt, fn)`: spawn, landed, lost, sensor(sensorFixture, otherBody), pieceContact(pa,pb), tick. Fields: `active`, `lastPlaced`, `placedOrder`, `pieces`, `upcoming {fast,ice,auto}` (counters for next-N pieces), `pendingMods`, `effects` (array of `{update(board,dt)->false to drop}`), `extras` (`{body, kind:'platform'|'heart', w, h}`), `frozen` (no more spawns). Piece: `{id, kind, cells, scale, color, state:'active'|'placed'|'lost'|'removed'|'bubble', mods:{stone,petrify,ice,ivy,fast,auto,balloon,autoRotate,noRotate,ghosted}, body}`. Contact callbacks run inside world.step: never create/destroy bodies there, set flags and act in effect updates.
  - Match API (client/src/game/match.js, T3 skeleton): players `{id,name,type:'local'|'bot'|'remote', board, snapshot, status:'playing'|'finished'|'out', lives, maxLives}`, `update(dt)`, `overlayFor(player)` -> `{goalY, goalLabel, limitY, limitLabel, mist, grass:[pieceIds], dead}`, `offerFor(player)` -> `[lightSpell, darkSpell]|null`, `castMagic(index)`, `control(action,arg)`, `on('toast'|'end', fn)`; `end` payload `{title, detail, ranking:[strings]}`; `toast(text, kind:'good'|'bad', playerId)`. UI text via `t()` from client/src/i18n.js (keys already exist: goal, limit, youWin, youLose, winnerIs, survived, lostBlock, lifeLost, overLimit, eliminated, finished, spell_*).
  - Race: goal line at height 20 blocks (option `goalHeight`); a player wins when tower height >= goal continuously for 3 s with the tower settled; lost blocks just remove height. First to win ends the match; ranking by finish then height.
  - Survival: 3 lives (max 3), limit line at 14 blocks; each lost piece costs 1 life; tower height above the limit for 2 s costs 1 life and removes the topmost placed piece; fall speed rises 10 % every 30 s; 0 lives -> status 'out' and board.frozen. Match ends when <=1 player remains playing (solo: when the player is out); ranking by survival time. Solo result detail uses `survived`.
  - Magic: a player earns a magic opportunity every 7 landed pieces; the offer is one random light + one random dark spell; Super appears as the dark option with 10 % chance and Super Duper 4 %. Dark spells target the rival with the highest tower that is still playing (none in solo: offer only light; the dark slot still shows but casting it does nothing is NOT allowed — in solo offer two light spells).
  - Spell effects (T5, `castSpell(board, name, ctx)` in spells.js; ctx `{rand}`): petrify -> active piece mods.petrify + color 'stone' (static on landing, Board already handles); ivy -> active mods.ivy (welds on landing, already handled); towerPiece -> static 3x1 stone platform beside the tower top (extras kind 'platform'), on the side with more room, 1-2 blocks below the top; autoBuild -> board.upcoming.auto = 5 and those pieces are placed automatically by the bot placement planner (T6 `planPlacement`) and dropped at once; extraLife -> heart sensor (extras kind 'heart') near tower top; touching it with a piece calls ctx.onLife(); undo -> remove board.lastPlaced; large -> reshapeActive scale 1.6; mystery -> reshapeActive random MYSTERY_SHAPES cells; slowDown -> active mods.balloon; fastBrick -> upcoming.fast = 5; iceBrick -> upcoming.ice = 4; autoRotate / noRotate -> active mods; bubble -> lastPlaced state 'bubble', gravityScale -0.15 (rises), popped (state back to 'placed', gravity 1) when another piece contacts it; removed if it rises 8 blocks or after 8 s; ghosts -> lastPlaced mods.ghosted, upward force lifting it (mass * 22) plus small sideways drift; released when another piece contacts it; removed after 7 s or 6 blocks up; mist -> board.fx.mistUntil = time + 12; grass -> board.fx.grass = {ids (lastPlaced + pieces whose centre is within 2.5 blocks), until: time + 15}; super = large + noRotate; superDuper = large + mystery + noRotate + fastBrick. Spell names (exact ids): LIGHT = petrify, ivy, towerPiece, autoBuild, extraLife, undo; DARK = large, mystery, slowDown, fastBrick, iceBrick, autoRotate, noRotate, bubble, ghosts, mist, grass; COMBOS = super, superDuper.
  - Bot (T6): `planPlacement(board)` -> `{x, rotations}` scoring candidate rotations 0-3 and x in 0.5 steps across platform +-2 using a height profile sampled with raycasts/AABB queries (lower landing, flatter surface, nearer centre, inside platform). `class Bot {constructor(board, {level:'easy'|'normal'|'hard', rand}); update(dt)}` rotates then moves toward the plan with a reaction delay (easy 0.35 s/step, normal 0.18, hard 0.08), soft drops once aligned (not on easy), occasionally errs on easy; `chooseMagic(offer)`.
  - Online (T7): JSON messages over /ws; client->server: hello{name}, create{}, join{code}, mode{mode}, start{}, state{snap (Board.snapshot), height, lives, status}, spell{target, spell}, result{status:'finished'|'out', time}, leave{}. server->client: welcome{id}, room{code, hostId, mode, players:[{id,name}], started}, error{code:'notFound'|'full'|'started'|'badRequest'}, start{seed, mode, players}, state{from, ...}, spell{from, spell}, ended{winnerId, ranking:[ids]}. Rooms: 4-letter codes (A-Z without I/O), max 4 players, host = first player (transfers on leave), only host can set mode/start, needs >=1 player (solo online allowed for testing), state relayed to others at most 15/s per client, spell relayed only to target in same room, match ends when race finisher reports or <=1 survival players remain; room deleted when empty. Validate every message (types, sizes: name <= 12 chars, snapshot <= 64 KB) and drop bad ones with error badRequest.
  - PWA (T8): manifest (name "Tetris² — Tower Wizards", short_name "Tetris²", display fullscreen, orientation any, background/theme #16123d, icons 192/512 + maskable), PNG icons generated by a Node script (no new deps; zlib PNG encoder) drawing a pixel-art tetromino tower, committed into client/public/icons; service worker client/public/sw.js: precache '/', '/index.html', manifest, icons; runtime stale-while-revalidate for same-origin GET; never cache /ws; versioned cache name with cleanup on activate; client/src/pwa.js exports `registerPWA({onInstallable})` that registers sw only in production (import.meta.env.PROD) and captures beforeinstallprompt for the #btn-install button.

- L5 (user, verbatim): "Quita al mago, debe tener esta apariencia" + reference image (NES Tetris 2P: black wells, blue diagonal-stripe frames, pixel font, grey stat boxes, orange-red NEXT, falling piece in colour, landed pieces white/grey). Added T10 NES-style visual redesign; Press Start 2P bundled via @fontsource (offline-safe).
- L6 evidence: T4 2cb36b5 (match 10 tests), T8 2dbae32 (pwa 9), T5 2c329c3 (spells 29), T7 0ce1eb4 (server 14; independent verifier PASS 20/20 abuse checks; native review blocked: no model configured for review-risk), T6 89e9068 (bot 8).
- L7 T9 follow-ups from the T7 verifier: allowlist spell names in shared/protocol.js, rate-limit spells, range-check height/lives, reject array snapshots, exact /ws path match.
