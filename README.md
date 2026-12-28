# Indian Border Ops 3D

A 3D browser multiplayer PVP first-person shooter set on the Himalayan border. It runs in a normal
phone or PC browser (touch controls on phones, mouse and keyboard on PCs).

- **Indian Army arsenal**: SIG 716 G2, AK-203, INSAS 1B1, Tavor TAR-21, ASMI 9mm, Dragunov SVD, Pistol Auto 9mm 1A and the Carl Gustaf M4 launcher. Air drops also carry the Sako TRG-42, Vidhwansak AMR and Negev NG7.
- **Border terrain**: a high-altitude sector with ridges, bunkers, a checkpoint, watchtowers, a frozen river valley and air-drop zones. The ground height is the same code on the server and in your browser, so what you see is what you bump into. The ground is painted with real-looking dust, scree, bare rock, snow and river ice, with a gravel road and wheel ruts between the two bases (see **Graphics**).
- **Cover**: sandbag walls, shipping containers (some open at one end: hiding places you can walk into) and jersey barriers at every cover site.
- **Tactical gear**: frag and smoke grenades, a missile strike, a first-person FPV attack drone and a third-person recon drone.
- **Air drops**: supply crates fall from the sky on a timer and carry the best weapons and armour.
- **Movement and healing**: sprint, crouch, prone, lean, bandages, first aid kits, medkits and energy drinks.
- **Accounts or guests**: play instantly as a guest, or register a callsign to keep your loadout and appear on the leaderboard.
- **Bot players**: play alone against bots, or let bots fill the empty places in a room with friends. They see, hear, react, miss and take cover like people do, and no two of them play the same way.
- **Your own border name**: every group names its territory anything it likes ("Siachen Wolves", "Thar Tigers"...), not only a country. One name per group.
- **Rooms with two groups**: whoever opens a room decides how big the groups are (1 to 5 players each). The friends who join pick either group freely.

---

## What is in this folder

```
indian-border-ops-3d/
├── frontend/   The game in the browser (Three.js + plain JavaScript, no build step)
├── backend/    REST API: guest/account sign-in, loadouts, arsenal list, leaderboard. Also serves the page.
├── server/     The multiplayer game server (Socket.IO). It decides everything that happens in a match.
├── shared/     Code that must be identical everywhere (weapons, tokens, world/terrain maths)
├── scripts/    start-all.mjs, check-all.mjs, sync-shared.mjs
└── test/       Tests that run the frontend, backend and server together
```

`shared/` is copied into the three parts by `npm run sync`, so each part still works when it is
deployed on its own. `npm run check:shared` tells you if a copy has been edited by mistake.

---

## Play on your Android phone (Termux)

You do not need a laptop. The phone runs the game server and the browser at the same time.

1. Install **Termux** from **F-Droid** (the Play Store copy is out of date).
2. Open Termux and run:
   ```
   pkg update -y && pkg upgrade -y
   pkg install -y nodejs-lts unzip
   termux-setup-storage
   ```
   Allow the storage permission when Android asks.
3. Unpack the game (the zip is in your Downloads folder):
   ```
   cd ~
   unzip ~/storage/downloads/indian-border-ops-3d.zip
   cd indian-border-ops-3d
   ```
4. Install the two packages the servers need (needs internet, once):
   ```
   npm run install:all
   ```
5. Start the game:
   ```
   termux-wake-lock
   npm start
   ```
6. Open **Chrome** on the same phone and go to **http://localhost:4000**. Turn the phone sideways, pick a callsign and press **DEPLOY**.

**Friends on the same Wi-Fi or hotspot:** `npm start` prints an address such as `http://192.168.1.23:4000`.
They open it in their browser and type the same room code as you (or tap **Invite friends** in the lobby and send them the link).
If it prints no address, look up your phone's Wi-Fi address in the Wi-Fi settings and use `http://<that address>:4000`.

**Just you:** open the lobby, choose the **Solo vs bots** tab and press **DEPLOY**. Bots fill your group and the enemy group.

**Keep it running:** keep Termux open (do not swipe it away) and leave `termux-wake-lock` on, or Android may stop the servers.
Stop the game with **Ctrl+C** (volume-down + C on the Termux keyboard row).

The browser needs internet once per session, because it loads the 3D library (three.js) and the Socket.IO
client from a public CDN. To play fully offline, see "Playing without internet" at the end.

## Play on a PC

```
npm run install:all
npm start
```

Open http://localhost:4000 in two tabs to try a match against yourself. You need Node.js 18.17 or newer.

---

## Controls

### Phone (landscape)

| What | How |
|---|---|
| Move | Put your left thumb anywhere on the left side and drag. Push all the way to sprint. |
| Look | Drag on the right side of the screen. |
| Fire | **FIRE** button (hold for automatic weapons). Slide your thumb while holding to aim. |
| Aim / scope | **AIM** (tap to switch on and off) |
| Jump, reload | **JUMP**, **RELOAD** |
| Crouch / prone / stand | **STANCE** (tap again to go lower, then back up) |
| Grenades | **FRAG**, **SMOKE** (the badge shows how many you have left) |
| Weapons | Tap the weapon chips at the bottom (rifle, pistol, launcher) |
| Missile, drones, camera, healing | **MORE** opens a drawer: MISSILE, FPV DRONE, RECON, VIEW, BANDAGE, FIRST AID, MEDKIT, ENERGY, CANCEL |
| Loot a crate | **LOOT** appears when you stand next to a landed crate |
| In a drone | Left thumb flies, right thumb looks. **UP / DOWN** change height, **BOOM** blows up an FPV drone, **EXIT** brings it home |
| Menu, settings, scoreboard | **☰** opens the menu (settings and leaving are inside it). Hold **≣** to see the scoreboard. |

### Keyboard and mouse

| Key | Action | Key | Action |
|---|---|---|---|
| W A S D | Move | Q / E | Lean left / right |
| Shift | Sprint | Space | Jump |
| C | Crouch | Z | Prone |
| Mouse | Look | Left click | Fire |
| Right click | Aim down sights | R | Reload |
| 1 / 2 / 3 | Primary / pistol / launcher | G / T | Frag / smoke grenade |
| 4 | Call a missile strike | 5 / 6 | FPV drone / recon drone |
| 7 / 8 / 9 / 0 | Bandage / first aid / medkit / energy drink | F | Loot a crate |
| V | First / third person | Tab | Scoreboard (hold) |
| X | Detonate FPV drone | B | Bring the drone home |
| Esc | Pause menu (it also opens when the mouse is released) | Shift / Space in a drone | Down / up |

---

## How a match works

- **Modes**: Team Deathmatch (two groups, first to 25 kills) and Free For All (first to 15 kills). A match lasts 8 minutes; the higher score wins and a tie is a draw.
- **Solo against bots**: the lobby's **Solo vs bots** tab starts a private match. Bots fill both groups, so you have teammates and enemies.
- **Rooms**: everybody who types the same room name lands in the same match. A room name is plain typed text: letters, numbers, spaces, dash, underscore and dot, in any language, up to 24 characters. The player who opens the room is the **room creator**. In **Match setup** the creator chooses the **players per group** (1 to 5, so a room holds up to 10 players), whether **empty places are filled with bots**, and the **bot skill** (easy, normal or hard). Everybody who joins later plays with those settings.
- **Two groups, free choice**: in Team Deathmatch every player picks **Bharat** or **OPFOR** (or **Auto**, the group with fewer players). Nobody is assigned a side. If a creator invites 7 friends, all 8 spread over the two groups however they like. When a group has all its places taken by players, the lobby says so and the player picks the other group.
- **Border names**: each group can have its own name, any plain text from 2 to 20 characters in any language (punctuation and emoji allowed) ("Siachen Wolves", "सियाचिन भेड़िये"). The first player to name a group sets its name for the whole match: **one name per group**, and later players on that side keep it. The two groups cannot share a name. The room creator may also name the enemy group. The names show in the score bar, the scoreboard and the result screen. A group nobody named is called BHARAT or OPFOR.
- **Bots**: bots fill the empty places so both groups have their full size. When a real player joins, a bot steps aside. When a player leaves, a bot takes the place again a few seconds later. Bots never keep a room open on their own.
- **Practice matches**: a match in which bots played is practice and is **not** sent to the leaderboard. Matches with real players only still count.
- **Respawn**: 4.5 seconds after you die, with 3 seconds of spawn protection.
- **Air drops**: the first one falls after 20 seconds, then one about every 45 seconds, up to 3 on the map.
- **Missile strike**: aim where it should land (22 to 120 metres away). Cooldown 45 seconds.
- **Drones**: the FPV drone is a flying bomb (22 seconds of flight), the recon drone watches from the sky for 30 seconds. Both have a 35 second cooldown and can be shot down.
- **Connection drops**: you have 30 seconds to come back and carry on as the same soldier.

---

## Putting it online

You need two small Node.js services (any host that runs Node and allows WebSockets: Render, Railway, Fly.io, a VPS...).

1. Create one long random secret and give the **same value** to both services:
   ```
   node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
   ```
2. **Backend** (folder `backend/`, start command `npm start`): set `NODE_ENV=production`, `SHARED_SECRET`, `TRUST_PROXY=1`,
   `CORS_ORIGIN` (your site's address) and `DATA_DIR` (a folder on a persistent disk, otherwise accounts are lost on every deploy).
3. **Game server** (folder `server/`, start command `npm start`): set `NODE_ENV=production`, `SHARED_SECRET` (same value),
   `BACKEND_URL` (the backend's public address) and `CORS_ORIGIN`.
4. Open `frontend/env.js` and put the public addresses in it:
   ```js
   window.__BORDER_OPS_ENV__ = {
     API_URL: 'https://your-backend.example.com',
     GAME_SERVER_URL: 'https://your-game-server.example.com'
   };
   ```
   The backend serves the `frontend/` folder by default, so players only need the backend's address.
   To host the page somewhere else (Netlify, Vercel...), upload `frontend/` there and set `SERVE_FRONTEND=0` on the backend.
5. Run **one** game-server instance: matches live in its memory.

The backend and the game server both refuse to start in production without `SHARED_SECRET`.

### Settings

| Variable | Where | Default | Meaning |
|---|---|---|---|
| `PORT` | both | 4000 / 5000 | Port to listen on |
| `SHARED_SECRET` | both | random for `npm start`; required in production | Signs login tokens and the match reports. Must be identical on both. |
| `BACKEND_URL` | server | `http://localhost:4000` | Where the game server sends finished-match results |
| `CORS_ORIGIN` | both | `*` | Allowed website origins, comma separated |
| `DATA_DIR` | backend | `backend/data` | Folder of `db.json` (accounts, leaderboard) |
| `TRUST_PROXY` | backend | off | Set to `1` behind a host's proxy so rate limits see real addresses |
| `SERVE_FRONTEND` | backend | on | `0` = do not serve the game page |
| `TOKEN_TTL_DAYS` | backend | 7 | How long a registered login stays valid (guests: 12 hours) |
| `MAX_ROOMS`, `ROOM_CAPACITY` | server | 20, 12 | Size limits. A room never holds more than twice its group size (10 at most). |
| `BOTS` | server | on | `off` switches bot players off in every room |
| `MAX_BOTS` | server | 40 | Most bots running at the same time across all rooms. It keeps a small host (for example Render's free plan) from being overloaded. |
| `BACKEND_PORT`, `GAME_PORT` | `npm start` | 4000, 5000 | Ports used by `npm start` |

Each of `backend/` and `server/` has a `.env.example` with these settings explained.
Page address options for testing: `?room=myroom` pre-fills the room code; on a local or private
network `?api=http://host:port&server=http://host:port` points the page at other servers.

---

## Graphics

What you see on the map, and how it is made. **Nothing is downloaded**: there are no image or model files. Every texture is painted by your
phone's graphics chip while the match loads (a fraction of a second), so the page stays small.

- **Sky and light**: a sky that is deep blue overhead and pale toward the horizon, soft drifting clouds, one sun that lights the land, casts the shadows and shines in the metal. Distant land fades into haze.
- **Far mountains**: beyond the playable map the land keeps going: ridges and snow peaks rise in layers and fade into blue haze (the camera sees out to 1600 m). The playable area itself is unchanged.
- **Ground cover**: dry mountain grass in tufts (bent and straight blades that sway in the wind), leafy shrubs, pebbles, stones, boulders and scree heaps. They grow only on bare earth: never on roads, cover-site pads, snow or ice, and never inside obstacles. Near plants are full; farther ones thin out and fade, so the frame rate holds. Rocks are grained and darkened where they meet the ground so they look settled, not placed.
- **Ground**: five surfaces (dust with pebbles, scree, bare rock, snow, river ice) blended by height and steepness. Snow lies on the high ground, the frozen river is ice, steep slopes are rock and scree. Large patches vary in colour so nothing looks tiled.
- **Roads and worn ground**: a pale gravel road runs from one base's motor pool, past the checkpoint, to the other's, with two wheel ruts in it. Tracks lead off it to the cover sites, footpaths to the watchtowers and hideouts. Cover sites, the bases and the checkpoint plaza are trampled bare. Oil stains darken the ground where vehicles wait.
- **Cover sites**: each is perfectly flat, so sandbag walls, containers and barriers really stand on the ground and nothing floats or sinks.
- **Props**: sandbag walls (eight rounded courses of woven bags), shipping containers in seven paints (corrugated steel, worn paint, rust, lettering and ID codes; some open at one end), and concrete Jersey barriers with steel lifting loops (about half painted in red and white bands).
- **Weapons**: all eleven weapons are modelled after their real counterparts (SIG 716, AK-203, INSAS, Tavor, ASMI, SVD, TRG-42, Vidhwansak, Negev NG7, 9 mm pistol, Carl Gustaf): receivers, rails, handguards, magazines, optics and sights in the real finishes (blued and parkerised steel, black and olive polymer, walnut, anodised aluminium, glass and clear reflex windows), not all black. In first person your gloved hands hold the grips and move with the weapon (reload, sprint, aiming down the sights). Other players carry the same weapons in their hands.
- **Soldiers**: other players (and you, in third-person view) are 1.78 m soldiers in proper uniform: camouflage blouse and trousers (Indian digital pattern for Bharat, a desert pattern for the opposing force, painted by your phone), plate carrier with magazine pouches, backpack and rolled mat, helmet with goggles and chin strap, gloves and boots with soles. They stand, crouch and lie prone at the right heights, walk and run with swinging legs and bending knees, lean around corners, aim up and down with the player, hold the weapon in both hands at the real grips, and fall down when killed: the arms go limp and the weapon drops to the ground beside them.
- **Soldiers far away**: the nearest few soldiers in view are drawn in full (five parts each: body, two legs, arms, weapon). The others are drawn as ONE simple shape in their stance (a few hundred triangles, one draw call), so a full room never costs more than a few detailed soldiers. How many and how far depends on the setting: Low 3 detailed soldiers up to 24 m, Medium 5 up to 28 m (simpler shapes up to 60 m), High 8 up to 38 m (simpler shapes up to 100 m).
- **Gunfire and explosions**: every shot flashes at the muzzle (a star and a jet of flame; the flash of your own weapon sits on the gun in your hands, so it moves with the recoil) and sends a glowing tracer down the line of fire at bullet speed. What the bullet hits decides what you see: dust and flying chips on earth, a white puff on snow, splinters on ice, grey dust and sparks on concrete, sand spilling out of a sandbag, bright sparks on steel, a red mist on a soldier. Bullet holes and scorch marks stay on the ground and walls for about 30 seconds and then fade. Spent cases fly out of your rifle. Grenades, rockets and missiles burst in a fireball with a smoke column that stands on the ground, a ring of dust and a scorch mark; rockets and missiles leave a smoke trail behind them; a smoke grenade makes a thick cloud for nine seconds. All of it costs three draw calls however much is going on, and nothing new is created while you play, so a long fight never stutters. Hits and flashes far away are drawn bigger so they are still seen. Low, Medium and High keep at most 170 / 340 / 640 particles and 24 / 56 / 140 marks alive at once.

| Setting | Resolution | Shadows | Reflections | Ground |
|---|---|---|---|---|
| Low | normal | off | off | 4 surfaces, no relief; short grass, shrubs and a few big boulders |
| Medium | 1.5x | on | sky reflections | + stones, denser grass, relief (stones and cracks catch the light), wheel ruts lean the surface |
| High | 2x, smoothed edges | sharp, big | sky reflections | + tall dense grass, rubble heaps, gravel surface, relief on every surface, a finer worn-ground map |

*Menu (☰) > Settings > Graphics.* **Auto** picks High on a computer, Low on a phone with 4 cores or fewer (or 3 GB or less), Medium on other phones, and lowers the resolution by itself if frames take too long.
If a phone cannot compile the ground shader, the game falls back to plain vertex colours instead of losing the ground. A lost graphics context ends the match with a message (go back to the lobby and join again).

For developers, under `frontend/js/render`:

- `env/`: the sun (`sun.js`: one direction and colour shared by the light, the shadow and the sky, so they always agree), the sky dome and clouds, and the reflection map.
- `veg/`: the ground cover. `layout.js` decides where each plant stands (same every match), `geometry.js` builds the tuft, shrub and rock shapes, `tiers.js` holds the counts and fade distances per quality level, `build.js` + `index.js` make the instanced meshes (one draw call per chunk) and `shader.js` does the fade, wind and snow hiding. Plants near the camera are shown fully; `follow()` trims the rest every frame.
- `ground/`: `lattice.js` + `mesh.js` (the terrain mesh: its lines pass exactly through the edges of every flat pad), `glsl.js` (the texture painters), `bake.js` (paints them into textures once), `groundmap.js` + `layout.js` (where the roads, tracks and bare patches are: edit `ROADS` and `YARDS` to move them), `shader.js` + `material.js` (blends everything inside three.js's standard material, so sun, shadows, fog and reflections work as for any object).
- `props/`: sandbags, containers, barriers and their textures. Where they stand comes from `shared/world.js` (`PROPS`), the same list the server uses for collision.
- `guns/`: the weapon models. `models.js` describes every weapon as parts (boxes, cylinders, lathes, extrusions), `kit.js` holds the finishes and helpers, `build.js` turns them into merged geometry per material and a cheaper copy for distant soldiers (`buildGunLod`), `model.js` makes the three.js meshes and materials, `hands.js` the gloved hands, and `../weapons.js` the first-person view model (recoil, sway, reload, aiming). `frontend/test/preview/guns.mjs` photographs every weapon from every side for checking.
- `soldier/` and `soldiers.js`: the soldier. `model.js` (shapes, poses, arm reach and the way each weapon is held), `camo.js` (the camouflage pictures), `gait.js` (the walking cycle), `lod.js` (distance rules and the cap on detailed soldiers per quality setting, `quality.soldierLod`) and `proxy.js` (the one-piece far soldier); `soldiers.js` poses them. `quality.soldierDetail` (0, 1, 2) sets how round the shapes are. `node frontend/test/preview/soldiers.mjs --sheet stances|walk|weapons|lean|dead|lod|far|detail|close|teams` photographs the soldiers (any pose or weapon with `--spec`), and `--selftest` runs one soldier through near, far, death and a new life and checks what is shown.
- `fx/` (drawn by `effects.js`): the gunfire and explosion effects. `atlas.js` paints one 4x4 sheet of pictures (puffs, dust, glow, streak, stars, flame jet, fireball, ring, chip, bullet hole, scorch) with the phone's graphics chip, 256 / 512 / 512 px by quality. `sim.js` is the particle simulation (fixed pools, nothing allocated while playing: gravity, drag, bounce, fade curves, oldest-first eviction), `surfaces.js` tells what a hit landed on (ground type from the terrain's height and slope, obstacle kind from the world), `recipes.js` holds every effect as a recipe (what to spawn for a muzzle flash, a hit on each surface, a casing, each kind of explosion, smoke, a trail), `core.js` runs the pools and decides how much to spawn by distance and load, and `gpu.js` draws it: three instanced layers (marks, particles, warning rings) with one shader that faces the camera, stretches streaks to at least a few pixels (so far tracers are seen), fades near the camera and applies the fog by hand. To add an effect, add a recipe in `recipes.js`, call it from `core.js` and `effects.js`, and add a case to `frontend/test/unit/fx.test.js` (the tests run all of it without a graphics chip).
- `frontend/test/preview/shoot.mjs` photographs the real game from chosen spots (with dummy soldiers placed by `--spots`, optional `ads` and `key` per spot) and with `--stats --budget` checks the frame cost; it stops with a clear message if the dummies cannot join the room. A spot may also carry an `fx` list to photograph effects: `{"call":"impact","args":[...]}` calls an effect, `{"step":0.4}` lets time pass (in 1/30 s steps), `{"fire":true}` fires your own weapon; in the arguments `"g"` or `"g+1.2"` as a height means the ground there (plus 1.2 m) and `{"$weapon":"ak203"}` stands for that weapon. Time is frozen between the steps, so the picture shows exactly that moment.
- Budgets (checked by `frontend/test/unit/quality.test.js` and measured with `shoot.mjs`): whole scene at most 110 / 170 / 280 draw calls and 70k / 140k / 320k triangles on Low / Medium / High. `node frontend/test/preview/shoot.mjs --stats --budget` photographs about 30 camera spots and fails if any goes over. The ground and road layout have their own tests (`ground.test.js`).

---

## Tests

```
npm test            runs everything below, one after another
npm run test:browser   the same plus the browser tests (needs Playwright and Chromium)
```

| Suite | What it covers |
|---|---|
| `server/test` | Combat, damage, grenades, rockets, missiles, drones, air drops, healing, anti-cheat, rate limits, message validation, rooms. Also the two groups (free choice, full groups, balancing), border names (one per group, no duplicates), bot filling and practice matches, and the bots themselves (sight through walls and smoke, walking around buildings, personalities, skill levels, whole 5 against 5 matches that must follow every rule). |
| `backend/test` | Sign-up and login, guests, tokens, loadouts, leaderboard, match reports, the database file |
| `frontend/test/unit` | Settings, REST client, connection and reconnect logic, movement, input, smoothing, game state, graphics quality, the sky and sun, the ground (mesh lines, flat cover-site pads, roads, the worn-ground map), the props, the gunfire and explosion effects (particle pools, what a hit landed on, every recipe, the budgets), small helpers (damage arrows, hit test, result text), the lobby's match form (room codes, groups, which border names may be typed, the request sent to the server) and source guards (imports resolve, no unsafe HTML, the 3D engine kept out of game logic) |
| `test/integration` | The real browser-side client code against the real backend and game server in one process: sign-in, join, walking without corrections, a cheat being pulled back, a fight, the leaderboard, play again, reconnect, a second device |
| `frontend/test/e2e` | A real Chromium page playing a whole match: lobby, accounts, keyboard and touch play, death and respawn, menus, drones, healing, reconnect, button layout on three phone sizes. Also the Solo vs bots tab, joining a room whose group already has a name, a full group, the invite link, and bots walking and shooting. |

**What these tests could not cover.** They were written and run on a machine without internet, so the
real packages (Express, Socket.IO, Three.js) were not installed there:

- The two small start-up files (`backend/src/index.js`, `server/src/index.js`) and `backend/src/app.js`, which connect Express and Socket.IO to the tested code, were run only against stand-ins. If something is wrong on your first start, it will be in those lines.
- The browser tests run the real Three.js (a copy in `frontend/test/vendor`) in a headless Chromium that draws with the processor, so they prove the game logic, controls, screens and that the 3D scene compiles and draws without errors, but not how fast it runs on a phone. Check that on your own phone, and use **Settings > Graphics** if it is slow.
- Touch feel (button size, thumb reach, sensitivity) can only be judged by playing.

---

## How it works (for developers)

- **The server is in charge.** The game server simulates every match at 30 Hz and sends each player a snapshot at 20 Hz. The browser sends only its wish (move, shoot, throw); hits, damage, kills and pickups are decided on the server. Other players are drawn about 100 ms in the past so their movement looks smooth.
- **Movement is checked, not trusted.** The browser walks with the same maths as the server (`shared/world.js`). The server allows a small "movement budget" per second; a player who is further off than 2.5 m is pulled back with a `correction` message, and an `epoch` counter makes the server ignore old movement messages sent before the pull-back.
- **Sign-in.** Passwords are hashed with scrypt. Login tokens are signed with HMAC-SHA256 using `SHARED_SECRET`; the game server verifies them itself and reports finished matches to the backend with a short-lived signed service token.
- **Abuse limits.** Every socket has per-event rate limits (flooding gets the player kicked), every message is sanitised, and the REST API has per-address rate limits and small request bodies.
- **The REST API is a table** (`backend/src/routes`), run by a dispatcher that does not depend on Express, so it is tested directly. `app.js` is the only file that connects it to Express.
- **Frontend layout**: `js/game` (input, movement, smoothing, state, the `Game` class that ties it together), `js/render` (everything that touches Three.js; the rest of the code never imports it), `js/ui` (lobby, HUD, touch controls, menus), `js/net` (REST and Socket.IO clients).
- **Client messages**: `join_match`, `player_move`, `switch_weapon`, `reload`, `shoot`, `throw_grenade`, `call_missile`, `deploy_drone`, `control_drone`, `drone_action`, `use_heal`, `cancel_heal`, `loot_airdrop`, `leave_match`.
- **Groups and names in the protocol**: `join_match` may carry `team` (`auto`, `bharat` or `opfor`), `teamName`, `enemyName` (only the room creator's counts) and `settings` (`teamSize` 1 to 5, `bots`, `difficulty`; only the room creator's counts). `match_joined` answers with `teams` (name and whether it was claimed), `settings`, `creator` and `teamNotice` (why a requested name was not used). The server sends `teams_updated` when a group gets its name. The rules live in `shared/teams.js`, which the lobby uses too, so the form and the server cannot disagree.
- **Looking at a room before joining**: the game server answers `GET /room/<code>` with the room's mode, size, both groups (name, players, bots, free places) and the minutes left, and nothing private. The lobby uses it to show the groups and which name boxes may still be used. It is rate limited per address.

### Bots

Bots live in `server/src/bots`. They are ordinary players as far as the rules go: a bot is a player object with no socket, and it acts only by calling the same handlers a real player's messages call (move, shoot, throw, heal). So the movement budget, weapon rules, damage and cooldowns apply to them exactly as to people, and nothing a human could not know is given to them.

- **What a bot knows**: the enemies inside its field of view that it has a line of sight to (buildings, hills and smoke block it; crouching and prone soldiers are harder to spot), gunfire and explosions it hears, the direction damage came from, and its team's radio callouts. It remembers an enemy for a few seconds after losing sight of it.
- **How it acts**: it reacts after a delay, turns the crosshair at a limited speed, tracks a moving target with some lag, aims with a small random wobble (never perfect), fires in bursts, strafes, crouches, takes cover and heals when hurt, retreats when low, throws grenades and smoke, calls missile strikes, and runs from grenades and strikes. It walks around buildings with A* on a coarse grid.
- **Why they do not repeat themselves**: every bot has its own personality (rusher, anchor, flanker, support, sniper or all-round), its own reaction time, aim and nerve, a weapon that suits it, and picks goals at random from what suits that personality (advance, hunt, flank, hold, loot, support, patrol). Two matches never play out the same way.
- **Skill**: easy, normal and hard change reaction time, turning speed, aim steadiness, memory and grenade use. In test duels a hard bot beats someone standing still in about 4 seconds on average, a normal bot in about 6 and an easy bot in about 9.
- **Cost**: a full room with nine bots uses about 0.14 ms per server tick on an ordinary computer (a tick lasts 33 ms), and `MAX_BOTS` caps the total across all rooms. A bot that throws an error is switched off after three errors, so one bad bot cannot stop a match.
- **Switching off**: `BOTS=off` removes bots from every room. A room creator can also untick **Fill empty places with bots**.
- **Balancing** lives in one file, `server/src/rules.js`; weapons are in `shared/arsenal.js` (run `npm run sync` after editing anything in `shared/`).

### Playing without internet

The page loads two libraries from a CDN: three.js 0.160.0 (`frontend/index.html`, the import map) and the Socket.IO client 4.7.5 (`frontend/js/net/socket.js`). To host them yourself, download those two files into `frontend/vendor/` and change the two addresses to point there.

### Limits to know about

- No lag compensation: shots are judged where the server sees players now, so a player with a very slow connection is at a disadvantage.
- Bots are scripted players with random personalities, not a trained AI. They make good company and practice. Matches with bots never reach the leaderboard.
- The group size and bot settings come from whoever opens the room. They cannot be changed after that; to change them, use a new room code.
- Matches live in memory. Restarting the game server ends all running matches.
- Accounts are kept in one JSON file (`db.json`). That is fine for friends and small communities, not for thousands of players.
- Chat, voice and anti-cheat beyond movement, rate and message checks are not included.

## Troubleshooting

| Message or problem | What to do |
|---|---|
| "Cannot reach the server" in the lobby | The backend is not running, or the page was opened from another address. Open the address `npm start` printed. |
| "Could not reach the game server" | The game server is not running or port 5000 is blocked. In production check `GAME_SERVER_URL` in `frontend/env.js`. |
| "Could not load the networking library" or a black screen | The phone has no internet for the CDN. See "Playing without internet". |
| `npm start` says the packages are not installed | Run `npm run install:all` once, with internet. |
| Slow or choppy | Menu (☰) > Settings > Graphics > Low (it applies from the next match). The game also lowers its resolution by itself when your device struggles. Close other apps. |
| Login works but a match never starts | `SHARED_SECRET` differs between the backend and the game server. |
| Friends cannot connect | Same Wi-Fi or hotspot, use the address with `:4000`, and make sure ports 4000 and 5000 are not blocked. |
| "NAME is full (5/5). Pick the other group." | That group's places are all taken by players. Pick the other group, or **Auto**. |
| "This match is full. Try another room." | Both groups are full. Use another room code. |
| "That name is already used by the other group." | The two groups cannot share a name. Choose a different border name. |
| "NAME already has its name." | Somebody on your side already named it. You play under that name; nothing to fix. |
| My match against bots is not on the leaderboard | Matches with bots are practice and do not count. Play a room with real players only, and untick **Fill empty places with bots**. |
| No bots appear | The room creator unticked the bots box, the server runs with `BOTS=off`, or `MAX_BOTS` is used up by other rooms. |
