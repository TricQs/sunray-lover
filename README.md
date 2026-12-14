# Sunray Lover

Real-time WebGPU + Three.js TSL volumetric **Sun Ray / God Ray** showcase featuring four richly textured worlds, **Nanite-style virtualized multi-LOD foliage**, **island-webgpu planar reflective water**, full 24-hour time-of-day cycle, obstacle-aware Walk exploration, and real-time indoor **Shadow-Mapped Occlusion + GTAO** lighting.

## Worlds
- **Mountain** — Alpine valley with stratified granite cliffs, snow peaks, planar reflective glacial river, 620 Nanite-LOD spruce/sugi/pine trees, and 4 clip-free vistas.
- **Village (Japanese Culture)** — Traditional Kyoto/Arashiyama-inspired valley with curved-eave *kawara* *machiya* houses, glowing *shoji* windows, vermilion arched *Taiko-bashi* drum bridge, *Senbon Torii* shrine path, 3-tiered hilltop *Pagoda*, *Tōrō* stone lanterns, planar reflective river, and 590 Nanite-LOD *Sakura*, *Momiji*, *Sugi*, *Kuromatsu*, and *Bamboo* trees.
- **City** — Normal-mapped glass & limestone skyscrapers with dusk/night illuminated facades, reflective Central Park Pond, and Nanite-LOD park & boulevard trees.
- **House (Cozy Japanese Kominka — 5 Connected Rooms)** — Single 4-story walkable Japanese residence with **Living Room** (*Washitsu & Engawa* overlooking a reflective koi pond & Japanese maple courtyard), **Bedroom** (*Shinshitsu* tatami & futon), **Bathroom** (*Hinoki Onsen* soaking bath with reflective water & silky steam), **Attic** (*Yaneura* with arched *marumado* gable window & skylights), and **Basement** (*Chikashitsu* chill tatami & vinyl lounge). Features full furniture/wall Walk collisions, real-time **Shadow-Mapped Occlusion** room lighting, **GTAO**, and balanced chill day/night illumination.

## God Ray & Camera Modes
- **Sun Rays**: `World-Wide`, `Wide 360°`, `POV Only` + Intensity, Haze, Far Reach & Cloud Breaks controls.
- **Camera**: `Vista` (`1–5`), `Cinematic` (anti-clipping flythrough / per-room dolly reel), `Walk` (`WASD`/Arrows, `Shift` sprint, `Space` jump, mobile touch joystick).
- Shortcuts: `1–5` Vista/Room · `V` Camera mode · `G` God Ray mode · `P` Pause time · `H` Hide/Show UI.

## Development

```bash
npm install
npm run dev
npm test
npm run build
```
