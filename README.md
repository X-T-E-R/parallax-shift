# PARALLAX SHIFT · 视角移轴

> Built for **GitHub Game Off 2026** (Theme: **SHIFT**)

**PARALLAX SHIFT** is an 8-chapter 3D optical-projection and spectral-phase diorama puzzle game built with Three.js, TypeScript, and Web Audio.

Rotate the brass astrolabe to align impossible sightlines, press **SHIFT** to smoothly interpolate the camera matrix between **Perspective** and **Orthographic** projection, weld broken stone bridges across depth, shield optical beams, and guide the clockwork lantern courier to the astrolabe beacon.

- **Play online**: https://zjuam.art/arcade-2026/parallax-shift/ (and playable directly in browser on itch.io)
- **License**: MIT (`LICENSE`)

## Theme Interpretation — SHIFT

1. **Projection Shift**: Press `Shift` (or `Space`) to morph the live camera matrix between Perspective and Orthographic projection, collapsing 3D depth separation into traversable 2D optical bridges along exact 45° sightlines.
2. **Spectral Phase Shift**: Toggle between Amber and Cyan optical bridge phases and use prisms, rotating stone causeways, beam shields, and a mirror twin to interlock paths across 8 handcrafted chapters.

## Controls

- **Click / Tap** walkable stone tiles (or use **WASD / Arrow keys**) to move the clockwork courier
- **`Q` / `E`** (or on-screen buttons): Rotate the diorama sightline by 90°
- **`Shift` / `Space`**: Morph between Perspective and Orthographic projection (Optical Weld)
- **`F`** (from Chapter 4 onward): Toggle spectral light phase (Amber / Cyan)
- **`Z` / `R`**: Undo last step / Restart chapter

## Chapters

1. Broken Bridge (`Par 1 Shift`) — Core perspective-to-orthographic bridge welding
2. Offset Tower (`Par 2 Shifts`) — Multi-elevation vertical alignment
3. Obelisk Eclipse (`Par 2 Shifts`) — Blocking optical hazard beams via perspective occlusion
4. Chromatic Prism (`Par 2 Shifts`) — Spectral Amber/Cyan phase switching
5. Rotating Causeway (`Par 2 Shifts`) — Mechanical gear bridge linkage
6. Mirror Pedals (`Par 2 Shifts`) — Synchronized mirror twin movement
7. Shadow Shield (`Par 2 Shifts`) — Twin beam shielding and remote prism trigger
8. Grand Astrolabe (`Par 3 Shifts`) — Finale combining projection welds, twin interlock, and remote levers

## Local Development & Verification

```bash
npm install
npm test       # Runs deterministic BFS solver & par/envelope/asset checks across all 8 chapters
npm run dev    # Local Vite dev server
npm run build  # Production build (dist/)
```

## Tech Stack & Credits

- **Engine**: Three.js (`0.181`), TypeScript, Vite, procedural Web Audio synthesis
- **3D Asset**: Clockwork courier (`public/models/clockwork_courier.glb`), generated with Tripo AI and post-processed for web glTF 2.0 PBR
- **AI Disclosure**: AI coding assistance was used during architecture, puzzle solver verification, and asset prototyping; all level graphs, camera interpolation math, and automated BFS tests were verified end-to-end.
