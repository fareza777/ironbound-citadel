# Ironbound Citadel

**2D Top-Down Mechanical Action Roguelike** by **F7 Developer** — built with **TypeScript + Vite + HTML5 Canvas 2D**, engineered for instant play (<1s load, ~4.5 MB bundle) on **CrazyGames, Poki, Itch.io, and standalone web portals**.

![Ironbound Citadel Cover](./public/assets/branding/cover_16x9.jpg)

## Highlights

- **4 Complete Mechanical Biomes** (each with bespoke tilesets, walls, gates, props, rhythmic floor hazards, ambient soundscape, 4 enemy archetypes, and a 3-phase Boss):
  1. **Sandstone Courtyard** — Boss: *The Sunforge Warden*
  2. **Clockwork Foundry** — Boss: *Arch-Gear Colossus*
  3. **Mossy Cistern** — Boss: *Aqueduct Leviathan-Engine*
  4. **Obsidian Spire** — Boss: *The Ironbound Sovereign*
- **4 Unlockable Armor Loadouts**: *Vanguard Ironclad* (balanced sabre), *Strider Scout* (rapid twin blades), *Foundry Bastion* (heavy shield & cleaver), and *Spire Engineer* (kinetic crossbow-lance).
- **Roguelike Dungeon & Progression**: Procedurally connected 8-room floors (Start, Combat, Armory, Workshop, 2-wave Challenge, Boss) with live minimap, 18 mechanical tactical room upgrades (pick 1 of 3, zero gacha), and permanent Base Camp Workshop meta-progression.
- **Responsive Dual Controls**:
  - **Desktop**: `WASD` / Arrow Keys to move, Mouse to aim, Left-Click / `J` to strike, `Space` / `Shift` / Right-Click to dash (i-frames), `E` to interact, `Esc` / `P` to pause.
  - **Mobile Web**: Auto-detected left virtual joystick + dedicated `STRIKE` (auto-aiming) and `DASH` touch pads.
- **Design & Compliance Standards (F7 Developer)**:
  - Instant Title Screen (**no splash screen**) for sub-5-second web portal play.
  - Default **English**, default **Light Mode** with instant **Light/Dark Theme Settings**, justified narrative copy, and compact viewport-fit UI.
  - **100% Faceless Armored Constructs**: All heroes, enemies, and bosses feature smooth featureless masks, closed helmets, or mechanical plates with zero eyes or facial details.
  - **100% Non-Musical Audio**: Procedural Web Audio API ambient environmental airflow/steam/water textures and tactile mechanical SFX only (zero musical instruments or BGM).
  - **Portal SDK Wrapper**: CrazyGames SDK v3 (`gameplayStart`, `gameplayStop`, `happytime`, midgame interstitial strictly between runs, opt-in rewarded ads, menu-only responsive banner, cloud Data API + `localStorage` fallback) with Poki & Standalone adapters. External **Remove Ads IAP (USD 4.99)** is enabled exclusively on standalone builds (`npm run build:standalone`) and automatically hidden on portal builds (`npm run build:portal`).

## Quick Start

```bash
npm install
npm run dev
```

## Portal & Standalone Builds

```bash
# Portal build (CrazyGames / Poki — external IAP automatically disabled)
npm run build:portal

# Standalone / Itch.io / PWA build (Remove Ads USD 4.99 IAP enabled)
npm run build:standalone
```

Upload the contents of `dist/` (or the generated `ironbound-citadel-portal-dist.zip`) directly to CrazyGames, Poki, or Itch.io. When uploading to CrazyGames, include `<script src="https://sdk.crazygames.com/crazygames-sdk-v3.js"></script>` in `index.html` if not injected automatically by the host.

## Scripts & Pipelines

- `tools/process_assets.py` — Chroma-key alpha cutout with global magenta despill, connected-component sprite segmentation, foot-baseline normalization, and 1:1 Icon / 16:9 Cover compositing.
- `tools/craft_enemies_vfx.py` — Biome-graded mechanical enemy sheets, kitbashed drone sheets, VFX/pickup atlas, manifest generator, and Light/Dark visual audit contact sheets.
- `tools/qa_browser_test.py` — Automated Desktop (`1280×720`) & Mobile (`844×390`, `390×844`) Chromium E2E verification suite.
