<div align="center">

# 🇮🇳 Indian Border Ops 3D

**A 3D Multiplayer Tactical 5v5 PVP FPS built with Three.js, Node.js, Express, and Socket.IO**

[![Play Live](https://img.shields.io/badge/Play%20Live-Render-ff9933?style=for-the-badge)](https://indian-border-ops-3d-1.onrender.com/)
[![Game Server](https://img.shields.io/badge/PVP%20Server-Socket.IO-138808?style=for-the-badge)](https://indian-border-ops-3d.onrender.com)
[![Three.js](https://img.shields.io/badge/3D%20Engine-Three.js-000000?style=for-the-badge&logo=three.js)](https://threejs.org/)
[![Node.js](https://img.shields.io/badge/Runtime-Node.js%2018+-339933?style=for-the-badge&logo=node.js&logoColor=white)](https://nodejs.org/)

*High-altitude Himalayan border combat featuring Indian Army weapons, 5v5 PVP with AI squad backfill, FPV/Recon drones, supply air drops, and mobile landscape touch controls.*

### 👉 **[Play Indian Border Ops 3D Live](https://indian-border-ops-3d-1.onrender.com/)**

</div>

---

## 🎮 Live Deployment

| Service | Role | URL |
| :--- | :--- | :--- |
| **Playable Game & REST API** | 3D Frontend + Auth, Loadouts & Ranks | [`https://indian-border-ops-3d-1.onrender.com/`](https://indian-border-ops-3d-1.onrender.com/) |
| **Authoritative PVP Server** | 20Hz Socket.IO Match Simulation | [`https://indian-border-ops-3d.onrender.com`](https://indian-border-ops-3d.onrender.com) |

> **Note:** On Render's free tier, services sleep after 15 minutes of inactivity and take ~30–45 seconds to wake up on the first request.

---

## ✨ Core Features

### 🔫 Indian Army Arsenal & Equipment
- **Assault & Battle Rifles:** SIG 716 G2 (`7.62×51mm`), AK-203 (`7.62×39mm`), INSAS 1B1 (`5.56×45mm`), Tavor TAR-21
- **SMG & LMG:** ASMI `9mm`, Negev NG7 *(Air Drop Tier)*
- **Marksman & Anti-Materiel:** Dragunov SVD, Sako TRG-42 *(Air Drop Tier)*, Vidhwansak `14.5mm` AMR *(Air Drop Tier)*
- **Sidearm & Launcher:** Pistol Auto `9mm` 1A, Carl Gustaf M4 `84mm` Recoilless Launcher

### ⚔️ Tactical Gameplay Mechanics
- **5v5 PVP + Smart AI Squads:** 10-player rooms (5 Bharat vs 5 OPFOR) with automatic bot backfill and seamless human-for-bot replacement.
- **Drones & Killstreaks:** 1st-Person **FPV Attack Drone** (manual detonation) & 3rd-Person **Recon Overwatch Drone**, plus 3/5/7-killstreak rewards (UAV Radar Sweep, FPV Recharge, Tactical Missile Strike).
- **Supply Air Drops & Healing:** Timed parachute supply crates with high-tier gear, alongside Bandages, First Aid Kits, Medkits, and Energy Drinks (boost bar + passive regen + sprint speed).
- **3D Border Sector:** Deterministic Himalayan heightmap shared between client and server, glacial river valley, walkable concrete bunkers, sandbag cover, armored patrol vehicles, and dynamic weather (`clear`, `snowfall`, `blizzard_fog`).

### 🛡️ Authoritative Server & Backend
- **Server-Side Occlusion & Anti-Cheat:** 3D Ray-vs-AABB bunker/cover collision, terrain ray-marching, distance damage falloff, speed-hack clamping, and server-enforced auto-reload.
- **Persistent Progression:** Atomic JSON storage, rate-limited auth, military rank progression (`Sepoy` → `Brigadier`), K/D tracking, and `no-cache` headers for instant mobile updates.

---

## 🏗️ Architecture (3-Part Split)

```text
indian-border-ops-3d/
├── frontend/                  # Three.js 3D WebGL Client + Mobile Touch HUD
│   ├── index.html             # Lobby, Loadout Selector & Tactical HUD
│   ├── css/style.css          # Glassmorphic UI & Landscape Mobile Layout
│   └── js/
│       ├── main.js            # 60FPS Render Loop, Minimap, FX & Socket Sync
│       ├── terrain.js         # 1024px PBR Maps, Bunkers, Vehicles & Snow
│       ├── player.js          # Articulated Camo Soldiers & Movement Controller
│       ├── weapons.js         # 3D Weapon Viewmodels & Web Audio Synth
│       ├── drones.js          # 1st/3rd-Person Drone Cameras & Meshes
│       ├── mobileControls.js  # Virtual Stick, Full-Screen Aim & Auto-Fire
│       ├── network.js         # REST API & Socket.IO Client Wrapper
│       └── config.js          # Backend & Game Server URLs
├── backend/                   # Node.js + Express REST API (Port 4000)
│   ├── server.js              # Express App, Rate Limiter & Static Serving
│   ├── data/
│   │   ├── arsenal.js         # Weapon & Healing Item Catalog
│   │   └── store.js           # Atomic JSON Store, Ranks & Match History
│   └── routes/                # /api/auth, /api/loadout, /api/leaderboard
└── server/                    # Authoritative 20Hz PVP Server (Port 5000)
    ├── gameServer.js          # Socket.IO Gateway & /health Telemetry
    ├── rooms/MatchRoom.js     # Match Loop, Auto-Reload, Rockets & Killstreaks
    └── systems/
        ├── terrainHeight.js   # Shared Heightmap & 3D Obstacle AABBs
        ├── ballistics.js      # Ray-Sphere Hitboxes & Distance Falloff
        ├── antiCheat.js       # Movement Clamping & Payload Validation
        ├── bots.js            # Line-of-Sight Tactical AI Squads
        ├── airdrop.js         # Timed High-Tier Supply Drops
        └── drones.js          # FPV & Recon Drone Flight Physics
```

---

## 🎯 Controls

| Action | Mobile (Landscape) | Desktop |
| :--- | :--- | :--- |
| **Move / Sprint** | Left Virtual Thumbstick | `W A S D` + `Shift` |
| **Aim** | Drag anywhere on screen | Mouse |
| **Fire / Detonate Drone** | `FIRE` button (Hold for Auto-Fire) | `Left Click` |
| **Aim Down Sights (ADS)** | `ADS` button | `Right Click` |
| **Stances & Lean** | `JMP` / `CRC` / `PRN` / `L<` / `>R` | `Space` / `C` / `Z` / `Q` `E` |
| **1st / 3rd Person** | `1P/3P` button | `V` |
| **Weapons & Reload** | `SWAP` / `RLD` (Auto-reloads on empty) | `1` `2` `3` / `R` |
| **Grenades & Missile** | `FRAG` / `SMK` / `MSL` | `G` / `T` / `4` |
| **FPV / Recon Drone** | `FPV` / `RCN` (`UP`/`DN`/`EXIT`) | `5` / `6` (`Esc` to exit) |
| **Heal / Boost & Loot** | `HEAL` / Tap Air Drop banner | `7` `8` `9` `0` / `F` |

---

## 🚀 Local Setup

1. **Clone the repository**
   ```bash
   git clone https://github.com/gaurav123jadhav123-cmd/indian-border-ops-3d.git
   cd indian-border-ops-3d
   ```
2. **Start the Game Server** (Port `5000`)
   ```bash
   cd server && npm install && npm start
   ```
3. **Start the Backend & Frontend** (Port `4000`)
   ```bash
   cd ../backend && npm install && npm start
   ```
4. Open `http://localhost:4000` in your browser (or multiple tabs to test PVP).

---

## ☁️ Cloud Deployment (Render)

1. **Game Server (`server/`):** Create a Render **Web Service** with Root Directory `server`, Build Command `npm install`, and Start Command `npm start`.
2. **Frontend Config:** Set `GAME_SERVER_URL` in `frontend/js/config.js` to your Game Server's `.onrender.com` URL.
3. **Backend & Frontend (`backend/`):** Create a second Render **Web Service** in the same region with Root Directory `backend`, Build Command `npm install`, and Start Command `npm start`.

---

## 🤝 Contributing

Contributions, bug reports, and feature ideas are welcome!
1. Fork the repository
2. Create a feature branch (`git checkout -b feature/your-feature`)
3. Commit your changes (`git commit -m "Add your feature"`)
4. Open a Pull Request

---

## 📄 License

This project is open-source and available under the [MIT License](LICENSE).
