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
- [ ] T4 (S5.3, S5.4) Game modes Race / Survival + match loop — inline
- [ ] T5 (S5.5) Spells and magic opportunities — inline
- [ ] T6 (S5.6) Bots and multi-board layout — inline
- [ ] T7 (S5.7, S6) Online rooms: ws server, protocol, client sync, remote spells — inline
- [ ] T8 (S3) PWA: manifest, icons, service worker — inline

Delivery strategy: ask-on-risk. Forecast > 400 authored lines; slice boundaries are recorded per commit.

## Log

- L1 (user, verbatim): "quiero crear el jugo. Pense usar next js para el server, y un front simple con js vanilla. Para las fisicas del juego planeo usar planck js. El objetivo del juego se encuentra en el punto md de la carpeta. El juego debera ser web y pwa. Se podra jugar tanto en pc como mobile"
- L2 (decisions, ask_user_question): Alcance v1 = "Núcleo + hechizos + online"; Server = "Node + Vite + ws (recomendado)"; Visual = "estilo pixel art"; Idioma UI = "Ambos (i18n)".
- L3: Online model chosen by the parent: each client simulates its own tower (planck is not cross-device deterministic); server relays snapshots, spells and results; shared seed gives every player the same piece sequence.
