# Sunray Lover

Real-time WebGPU + Three.js TSL volumetric **Sun Ray / God Ray** showcase featuring four distinct environments, full 24-hour time-of-day cycle, three camera modes, and three volumetric scattering modes.

## Worlds
- **Mountain** — Alpine valley with ridged snow peaks, glacial river reflections, 640 tiered pines, wooden overlook deck, and 4 curated vistas.
- **Village** — Rolling hillside countryside with 22 pitched-gable cottages, arched stone bridge, hilltop bell tower, rotating windmill, and dusk/night glowing windows.
- **City** — Golden-hour metropolis with 70+ glass & stone skyscrapers, dusk/night lit facades, central park pond, and urban canyon shafts.
- **House (Indoor)** — Single connected 4-story walkable home featuring **Living Room**, **Bedroom**, **Bathroom**, **Attic**, and **Basement** with precision indoor shadow-map godrays through Venetian blinds, mullioned windows, skylights, arched gable rose windows, and sunken basement window wells.

## God Ray Modes
- **World-Wide** — Long-range shadow-volume raymarching (`GodraysNode`) + 3D world-space volumetric shafts visible even from afar and oblique angles.
- **Wide 360°** — Shadow-volume god rays visible around the viewer.
- **POV Only** — Physically weighted Mie forward-scattering toward the sun.

## Camera & Controls
- **Vista** (`1–5`): Curated shots per world/room + drag to look around.
- **Cinematic**: Smooth automated flythrough / per-room architectural dolly reel.
- **Walk**: Free first-person exploration (`WASD` / Arrows, `Shift` sprint, `Space` jump, mobile touch joystick).
- Shortcuts: `V` camera mode · `G` god ray mode · `P` pause time · `H` hide/show UI.

## Development

```bash
npm install
npm run dev
npm test
npm run build
```
