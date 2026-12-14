import * as T from 'three/webgpu'
import {
  positionLocal,
  positionWorld,
  cameraPosition,
  mix,
  mx_noise_float,
  smoothstep,
  color,
  vec3,
  float,
} from 'three/tsl'
import {
  clock,
  sun,
  daylight,
  lamps,
  warmth,
  skyHorizon,
  skyZenith,
  random,
} from '../config.js'
import { getTextures } from '../textures.js'

const BASEMENT_Y = -3.4
const GROUND_Y = 0.0
const UPPER_Y = 3.6
const ATTIC_Y = 7.0
const ROOF_PEAK_Y = 12.2

function addBox(parent, w, h, d, x, y, z, mat, { cast = true, recv = true, ry = 0, rx = 0, rz = 0 } = {}) {
  const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat)
  m.position.set(x, y, z)
  if (rx || ry || rz) m.rotation.set(rx, ry, rz)
  m.castShadow = cast
  m.receiveShadow = recv
  parent.add(m)
  return m
}

// Watertight architectural wall builder with zero z-fighting around rectangular window/door cutouts
function buildWallWithOpenings(
  parent,
  {
    axis, // 'z' (wall sits at z = fixedPos, u = x) or 'x' (wall sits at x = fixedPos, u = z)
    fixedPos,
    uMin,
    uMax,
    yMin,
    yMax,
    thickness = 0.28,
    mat,
    openings = [],
  },
) {
  const sorted = [...openings].sort((a, b) => a.u0 - b.u0)

  const placeSegment = (u0, u1, y0, y1) => {
    const du = u1 - u0
    const dy = y1 - y0
    if (du <= 0.02 || dy <= 0.02) return
    const uc = (u0 + u1) * 0.5
    const yc = (y0 + y1) * 0.5
    if (axis === 'z') {
      addBox(parent, du, dy, thickness, uc, yc, fixedPos, mat)
    } else {
      addBox(parent, thickness, dy, du, fixedPos, yc, uc, mat)
    }
  }

  let cursor = uMin
  for (const op of sorted) {
    placeSegment(cursor, op.u0, yMin, yMax)
    placeSegment(op.u0, op.u1, yMin, op.y0)
    placeSegment(op.u0, op.u1, op.y1, yMax)
    cursor = op.u1
  }
  placeSegment(cursor, uMax, yMin, yMax)
}

// Architectural window frame with optional vertical mullions, horizontal louvers/blinds, or cellar bars
function addWindowAssembly(
  parent,
  {
    axis,
    fixedPos,
    u0,
    u1,
    y0,
    y1,
    frameMat,
    slatMat,
    mullions = 2,
    transoms = 1,
    louvers = 0,
    louverTilt = 0.38,
    depth = 0.32,
  },
) {
  const du = u1 - u0
  const dy = y1 - y0
  const uc = (u0 + u1) * 0.5
  const yc = (y0 + y1) * 0.5
  const bar = 0.085

  const put = (wu, wy, wd, u, y, tilt = 0) => {
    if (axis === 'z') {
      addBox(parent, wu, wy, wd, u, y, fixedPos, slatMat || frameMat, { rx: tilt })
    } else {
      addBox(parent, wd, wy, wu, fixedPos, y, u, slatMat || frameMat, { rz: tilt })
    }
  }

  // Outer perimeter sill & jambs
  if (axis === 'z') {
    addBox(parent, du + 0.14, 0.1, depth + 0.08, uc, y0 + 0.04, fixedPos, frameMat)
    addBox(parent, du + 0.1, 0.09, depth, uc, y1 - 0.04, fixedPos, frameMat)
    addBox(parent, bar, dy, depth, u0 + bar * 0.5, yc, fixedPos, frameMat)
    addBox(parent, bar, dy, depth, u1 - bar * 0.5, yc, fixedPos, frameMat)
  } else {
    addBox(parent, depth + 0.08, 0.1, du + 0.14, fixedPos, y0 + 0.04, uc, frameMat)
    addBox(parent, depth, 0.09, du + 0.1, fixedPos, y1 - 0.04, uc, frameMat)
    addBox(parent, depth, dy, bar, fixedPos, yc, u0 + bar * 0.5, frameMat)
    addBox(parent, depth, dy, bar, fixedPos, yc, u1 - bar * 0.5, frameMat)
  }

  // Vertical mullions (sculpt crisp vertical volumetric sheets)
  for (let i = 1; i <= mullions; i++) {
    const u = u0 + (du * i) / (mullions + 1)
    put(0.055, dy - 0.12, 0.14, u, yc)
  }

  // Horizontal transom bars
  for (let j = 1; j <= transoms; j++) {
    const y = y0 + (dy * j) / (transoms + 1)
    put(du - 0.12, 0.055, 0.12, uc, y)
  }

  // Slatted Venetian blinds / cedar louvers (cast signature striped godrays across interiors!)
  if (louvers > 0) {
    const step = (dy - 0.24) / (louvers + 1)
    for (let k = 1; k <= louvers; k++) {
      const y = y0 + 0.12 + k * step
      put(du - 0.14, 0.022, 0.12, uc, y, louverTilt)
    }
  }
}

// Floor slab with optional rectangular stairwell cutout
function addSlabWithCutout(parent, yTop, thickness, mat, cutout = null) {
  const yc = yTop - thickness * 0.5
  if (!cutout) {
    addBox(parent, 20.1, thickness, 14.1, 0, yc, 0, mat)
    return
  }
  const { x0, x1, z0, z1 } = cutout
  // Left strip [-10.05, x0]
  if (x0 > -10.05) {
    addBox(parent, x0 + 10.05, thickness, 14.1, (-10.05 + x0) * 0.5, yc, 0, mat)
  }
  // Right strip [x1, 10.05]
  if (x1 < 10.05) {
    addBox(parent, 10.05 - x1, thickness, 14.1, (x1 + 10.05) * 0.5, yc, 0, mat)
  }
  // Front strip between x0..x1: [-7.05, z0]
  if (z0 > -7.05) {
    addBox(parent, x1 - x0, thickness, z0 + 7.05, (x0 + x1) * 0.5, yc, (-7.05 + z0) * 0.5, mat)
  }
  // Back strip between x0..x1: [z1, 7.05]
  if (z1 < 7.05) {
    addBox(parent, x1 - x0, thickness, 7.05 - z1, (x0 + x1) * 0.5, yc, (z1 + 7.05) * 0.5, mat)
  }
}

// Open timber staircase connecting yStart (at zStart) up to yEnd (at zEnd)
function addStaircase(parent, { xCenter, width, zStart, zEnd, yStart, yEnd, steps = 14, woodMat, railMat }) {
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps
    const z = T.MathUtils.lerp(zStart, zEnd, t)
    const y = T.MathUtils.lerp(yStart, yEnd, (i + 1) / steps)
    const treadDepth = Math.abs(zEnd - zStart) / steps + 0.05
    addBox(parent, width, 0.07, treadDepth, xCenter, y - 0.035, z, woodMat)
  }
  // Sloped side stringers & handrail
  const dz = zEnd - zStart
  const dy = yEnd - yStart
  const len = Math.hypot(dz, dy)
  const pitch = -Math.atan2(dy, dz)
  const zMid = (zStart + zEnd) * 0.5
  const yMid = (yStart + yEnd) * 0.5
  for (const s of [-1, 1]) {
    const sx = xCenter + s * (width * 0.5 - 0.05)
    addBox(parent, 0.08, 0.22, len, sx, yMid - 0.08, zMid, railMat, { rx: pitch })
    addBox(parent, 0.06, 0.06, len, sx, yMid + 0.92, zMid, railMat, { rx: pitch })
    // Baluster posts
    for (let p = 0; p <= 4; p++) {
      const f = p / 4
      addBox(
        parent,
        0.045,
        0.95,
        0.045,
        sx,
        T.MathUtils.lerp(yStart, yEnd, f) + 0.45,
        T.MathUtils.lerp(zStart, zEnd, f),
        railMat,
      )
    }
  }
}

export function buildHouseWorld() {
  const root = new T.Group()
  const tex = getTextures()
  const rand = random(9090)

  // --- Shared PBR Interior & Exterior Materials ---
  const plasterMat = new T.MeshStandardMaterial({
    map: tex.plaster,
    roughness: 0.92,
    metalness: 0.02,
    color: 0xf0e7d8,
  })
  const exteriorWallMat = new T.MeshStandardMaterial({
    map: tex.plaster,
    roughness: 0.88,
    color: 0xd9cebc,
  })
  const hardwoodMat = new T.MeshStandardMaterial({
    map: tex.hardwood,
    roughness: 0.58,
    metalness: 0.04,
  })
  const atticFloorMat = new T.MeshStandardMaterial({
    map: tex.atticWood,
    roughness: 0.84,
    metalness: 0.02,
  })
  const tileMat = new T.MeshStandardMaterial({
    map: tex.tile,
    roughness: 0.34,
    metalness: 0.06,
  })
  const brickMat = new T.MeshStandardMaterial({
    map: tex.brick,
    roughness: 0.92,
    color: 0xc29e88,
  })
  const concreteMat = new T.MeshStandardMaterial({
    map: tex.concrete,
    roughness: 0.92,
    color: 0x999ea2,
  })
  const darkWoodMat = new T.MeshStandardMaterial({
    color: 0x4b3322,
    roughness: 0.72,
  })
  const warmOakMat = new T.MeshStandardMaterial({
    color: 0x8b623e,
    roughness: 0.62,
  })
  const cedarSlatMat = new T.MeshStandardMaterial({
    color: 0x6f4a2c,
    roughness: 0.68,
  })
  const ironMat = new T.MeshStandardMaterial({
    color: 0x26292e,
    roughness: 0.44,
    metalness: 0.72,
  })
  const chromeMat = new T.MeshStandardMaterial({
    color: 0xdce2e8,
    roughness: 0.16,
    metalness: 0.92,
  })
  const porcelainMat = new T.MeshStandardMaterial({
    color: 0xf4f2ee,
    roughness: 0.22,
    metalness: 0.05,
  })
  const linenMat = new T.MeshStandardMaterial({
    color: 0xe7dfd1,
    roughness: 0.94,
  })
  const sageFabricMat = new T.MeshStandardMaterial({
    color: 0x6c7c68,
    roughness: 0.92,
  })
  const leatherMat = new T.MeshStandardMaterial({
    color: 0x5c3622,
    roughness: 0.56,
  })
  const rugMat = new T.MeshStandardMaterial({
    map: tex.rug,
    roughness: 0.96,
  })
  const plantLeafMat = new T.MeshStandardMaterial({
    color: 0x3b6333,
    roughness: 0.76,
  })
  const terracottaMat = new T.MeshStandardMaterial({
    color: 0xb1623e,
    roughness: 0.82,
  })
  const roofMat = new T.MeshStandardMaterial({
    map: tex.roof,
    roughness: 0.85,
  })
  const glassMat = new T.MeshStandardMaterial({
    color: 0xcbe2ec,
    transparent: true,
    opacity: 0.22,
    roughness: 0.1,
    metalness: 0.12,
    depthWrite: false,
  })

  // Reactive warm lamp bulb material (auto-glows gently at dusk/night)
  const lampGlowMat = new T.MeshStandardNodeMaterial({ roughness: 0.3 })
  lampGlowMat.colorNode = color(0xfff1d6)
  lampGlowMat.emissiveNode = color(0xffc97a).mul(lamps.mul(2.4).add(0.18))

  const fireGlowMat = new T.MeshStandardNodeMaterial({ roughness: 0.4 })
  fireGlowMat.colorNode = color(0xff8e42)
  fireGlowMat.emissiveNode = color(0xff6b22)
    .mul(lamps.mul(2.8).add(0.45))
    .mul(clock.mul(7).sin().mul(0.12).add(0.92))

  // =========================================================================
  // 1) FLOOR SLABS & CONNECTED STAIRWELL CUTOUTS
  // =========================================================================
  // Basement solid floor slab
  addSlabWithCutout(root, BASEMENT_Y, 0.3, concreteMat, null)

  // Ground floor slab (Living Room + Bathroom) with Basement stairwell opening
  // Left/Living room hardwood top + Bathroom travertine tile overlay
  addSlabWithCutout(root, GROUND_Y, 0.24, hardwoodMat, {
    x0: -9.6,
    x1: -7.4,
    z0: 1.8,
    z1: 6.6,
  })
  // Bathroom travertine floor overlay (X: 3..9.9, Z: -6.9..6.9)
  addBox(root, 6.9, 0.03, 13.8, 6.45, GROUND_Y + 0.015, 0, tileMat, { cast: false })

  // Upper floor slab (Master Bedroom) with Ground->Upper stairwell opening + warm plaster ceiling soffit below!
  addSlabWithCutout(root, UPPER_Y, 0.24, hardwoodMat, {
    x0: 0.2,
    x1: 2.4,
    z0: 1.8,
    z1: 6.6,
  })
  addSlabWithCutout(root, UPPER_Y - 0.24, 0.04, plasterMat, {
    x0: 0.2,
    x1: 2.4,
    z0: 1.8,
    z1: 6.6,
  })

  // Attic floor slab with Upper->Attic stairwell opening + warm plaster Bedroom ceiling soffit below!
  addSlabWithCutout(root, ATTIC_Y, 0.24, atticFloorMat, {
    x0: -9.6,
    x1: -7.4,
    z0: 1.8,
    z1: 6.6,
  })
  addSlabWithCutout(root, ATTIC_Y - 0.24, 0.04, plasterMat, {
    x0: -9.6,
    x1: -7.4,
    z0: 1.8,
    z1: 6.6,
  })
  // Waterproof perimeter baseboard curbs in Basement to prevent any 1px shadow-bias light pinholes
  addBox(root, 20.6, 0.32, 0.48, 0, BASEMENT_Y + 0.06, -7.08, concreteMat)
  addBox(root, 20.6, 0.32, 0.48, 0, BASEMENT_Y + 0.06, 7.08, concreteMat)
  addBox(root, 0.48, 0.32, 14.6, 10.08, BASEMENT_Y + 0.06, 0, concreteMat)
  addBox(root, 0.48, 0.32, 14.6, -10.08, BASEMENT_Y + 0.06, 0, concreteMat)

  // =========================================================================
  // 2) EXTERIOR SHELL WALLS WITH PRECISION SUNRAY WINDOW APERTURES
  // =========================================================================
  // --- BASEMENT WALLS (Y: -3.4 to 0.0) ---
  // +X Basement wall: 3 high barred cellar window wells!
  const bmtOpenX = [
    { u0: -5.2, u1: -3.2, y0: -1.18, y1: -0.24 },
    { u0: -1.2, u1: 0.8, y0: -1.18, y1: -0.24 },
    { u0: 2.6, u1: 4.6, y0: -1.18, y1: -0.24 },
  ]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: 10,
    uMin: -7,
    uMax: 7,
    yMin: BASEMENT_Y,
    yMax: GROUND_Y,
    thickness: 0.34,
    mat: concreteMat,
    openings: bmtOpenX,
  })
  for (const op of bmtOpenX) {
    addWindowAssembly(root, {
      axis: 'x',
      fixedPos: 10,
      ...op,
      frameMat: ironMat,
      slatMat: ironMat,
      mullions: 3,
      transoms: 1,
      depth: 0.38,
    })
  }

  // -Z Basement wall: 3 high barred cellar window wells!
  const bmtOpenZ = [
    { u0: -7.0, u1: -4.8, y0: -1.18, y1: -0.24 },
    { u0: -1.2, u1: 1.0, y0: -1.18, y1: -0.24 },
    { u0: 4.4, u1: 6.6, y0: -1.18, y1: -0.24 },
  ]
  buildWallWithOpenings(root, {
    axis: 'z',
    fixedPos: -7,
    uMin: -10,
    uMax: 10,
    yMin: BASEMENT_Y,
    yMax: GROUND_Y,
    thickness: 0.34,
    mat: brickMat,
    openings: bmtOpenZ,
  })
  for (const op of bmtOpenZ) {
    addWindowAssembly(root, {
      axis: 'z',
      fixedPos: -7,
      ...op,
      frameMat: ironMat,
      slatMat: ironMat,
      mullions: 3,
      transoms: 1,
      depth: 0.38,
    })
  }

  // Solid -X and +Z Basement retaining walls (brick + concrete)
  addBox(root, 0.34, 3.4, 14.3, -10, -1.7, 0, concreteMat)
  addBox(root, 20.3, 3.4, 0.34, 0, -1.7, 7, brickMat)

  // --- GROUND FLOOR WALLS (Y: 0.0 to 3.6) ---
  // -Z Front Panoramic Sun Wall (Living Room + Bathroom)
  const gfOpenZ = [
    { u0: -8.4, u1: -3.6, y0: 0.38, y1: 3.18 }, // Living Room panorama west
    { u0: -2.4, u1: 1.9, y0: 0.38, y1: 3.18 }, // Living Room panorama east
    { u0: 4.4, u1: 8.6, y0: 0.95, y1: 3.18 }, // Bathroom spa front window
  ]
  buildWallWithOpenings(root, {
    axis: 'z',
    fixedPos: -7,
    uMin: -10,
    uMax: 10,
    yMin: GROUND_Y,
    yMax: UPPER_Y,
    mat: plasterMat,
    openings: gfOpenZ,
  })
  addWindowAssembly(root, {
    axis: 'z',
    fixedPos: -7,
    ...gfOpenZ[0],
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 4,
    transoms: 2,
  })
  addWindowAssembly(root, {
    axis: 'z',
    fixedPos: -7,
    ...gfOpenZ[1],
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 3,
    transoms: 2,
  })
  addWindowAssembly(root, {
    axis: 'z',
    fixedPos: -7,
    ...gfOpenZ[2],
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 3,
    transoms: 1,
    louvers: 6,
    louverTilt: 0.32,
  })

  // +X Ground Wall (Bathroom Golden-Hour Louvered Spa Window!)
  const gfOpenEast = [{ u0: -4.8, u1: 2.2, y0: 0.88, y1: 3.18 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: 10,
    uMin: -7,
    uMax: 7,
    yMin: GROUND_Y,
    yMax: UPPER_Y,
    mat: tileMat,
    openings: gfOpenEast,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: 10,
    ...gfOpenEast[0],
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 3,
    transoms: 0,
    louvers: 10,
    louverTilt: 0.34,
  })

  // -X Ground Wall (Living Room Morning Venetian Blind Window)
  const gfOpenWest = [{ u0: -4.8, u1: 0.6, y0: 0.58, y1: 3.1 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: -10,
    uMin: -7,
    uMax: 7,
    yMin: GROUND_Y,
    yMax: UPPER_Y,
    mat: plasterMat,
    openings: gfOpenWest,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: -10,
    ...gfOpenWest[0],
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 2,
    transoms: 0,
    louvers: 10,
    louverTilt: -0.34,
  })

  // +Z Ground Back Wall (solid cozy bookshelf/hearth backdrop)
  addBox(root, 20.3, 3.6, 0.28, 0, 1.8, 7, plasterMat)

  // Interior Partition Wall between Living Room & Bathroom at X = 3.0
  // Open doorway (Z: 3.0..5.2) + high sunlit clerestory ribbon (Z: -5.4..1.8, Y: 2.65..3.22) so golden +X rays also sweep into Living Room!
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: 3.0,
    uMin: -6.9,
    uMax: 6.9,
    yMin: GROUND_Y,
    yMax: UPPER_Y,
    thickness: 0.22,
    mat: plasterMat,
    openings: [
      { u0: -5.4, u1: 1.8, y0: 2.68, y1: 3.24 },
      { u0: 3.0, u1: 5.2, y0: 0, y1: 2.55 },
    ],
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: 3.0,
    u0: -5.4,
    u1: 1.8,
    y0: 2.68,
    y1: 3.24,
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 5,
    transoms: 0,
    depth: 0.24,
  })
  // Timber doorframe trim
  addBox(root, 0.28, 2.55, 0.08, 3.0, 1.275, 3.02, darkWoodMat)
  addBox(root, 0.28, 2.55, 0.08, 3.0, 1.275, 5.18, darkWoodMat)
  addBox(root, 0.28, 0.1, 2.28, 3.0, 2.58, 4.1, darkWoodMat)
  // Living Room gallery artwork & walnut credenza on the partition wall (X = 2.86)
  addBox(root, 0.45, 0.72, 2.8, 2.64, 0.36, -1.6, warmOakMat)
  for (const az of [-2.4, -0.8]) {
    addBox(root, 0.06, 1.05, 0.85, 2.86, 1.72, az, darkWoodMat)
    addBox(root, 0.07, 0.88, 0.68, 2.84, 1.72, az, az < -1.5 ? terracottaMat : sageFabricMat, { cast: false })
  }

  // --- UPPER FLOOR WALLS (Master Bedroom, Y: 3.6 to 7.0) ---
  const ufOpenZ = [
    { u0: -7.8, u1: -1.6, y0: 4.25, y1: 6.55 },
    { u0: 0.8, u1: 7.8, y0: 4.25, y1: 6.55 },
  ]
  buildWallWithOpenings(root, {
    axis: 'z',
    fixedPos: -7,
    uMin: -10,
    uMax: 10,
    yMin: UPPER_Y,
    yMax: ATTIC_Y,
    mat: plasterMat,
    openings: ufOpenZ,
  })
  for (const op of ufOpenZ) {
    addWindowAssembly(root, {
      axis: 'z',
      fixedPos: -7,
      ...op,
      frameMat: darkWoodMat,
      slatMat: cedarSlatMat,
      mullions: 3,
      transoms: 1,
    })
  }

  // +X Bedroom Golden-Hour Slatted Shutter Window (beams straight onto the bed!)
  const ufOpenEast = [{ u0: -4.6, u1: 2.6, y0: 4.22, y1: 6.55 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: 10,
    uMin: -7,
    uMax: 7,
    yMin: UPPER_Y,
    yMax: ATTIC_Y,
    mat: plasterMat,
    openings: ufOpenEast,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: 10,
    ...ufOpenEast[0],
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 3,
    transoms: 0,
    louvers: 11,
    louverTilt: 0.36,
  })

  // -X Bedroom Morning Window
  const ufOpenWest = [{ u0: -4.6, u1: 0.8, y0: 4.3, y1: 6.45 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: -10,
    uMin: -7,
    uMax: 7,
    yMin: UPPER_Y,
    yMax: ATTIC_Y,
    mat: plasterMat,
    openings: ufOpenWest,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: -10,
    ...ufOpenWest[0],
    frameMat: darkWoodMat,
    slatMat: cedarSlatMat,
    mullions: 2,
    transoms: 0,
    louvers: 9,
    louverTilt: -0.35,
  })

  // +Z Bedroom Back Wall
  addBox(root, 20.3, 3.4, 0.28, 0, 5.3, 7, plasterMat)

  // --- ATTIC GABLE WALLS & PITCHED ROOF WITH SKYLIGHTS (Y: 7.0 to 12.2) ---
  // Build true triangular gable end walls at X = +10 and X = -10 with big rose/gable window cutout!
  const buildAtticGable = (xPos) => {
    const shape = new T.Shape()
    shape.moveTo(-7.05, 0)
    shape.lineTo(7.05, 0)
    shape.lineTo(0, ROOF_PEAK_Y - ATTIC_Y)
    shape.closePath()
    // Arched/cathedral window hole centered in the gable
    const hole = new T.Path()
    hole.moveTo(-2.1, 0.65)
    hole.lineTo(2.1, 0.65)
    hole.lineTo(2.1, 2.35)
    hole.absarc(0, 2.35, 2.1, 0, Math.PI, false)
    hole.closePath()
    shape.holes.push(hole)

    const geo = new T.ExtrudeGeometry(shape, { depth: 0.3, bevelEnabled: false })
    geo.rotateY(Math.PI / 2)
    geo.translate(xPos - 0.15, ATTIC_Y, 0)
    const wall = new T.Mesh(geo, exteriorWallMat)
    wall.castShadow = true
    wall.receiveShadow = true
    root.add(wall)

    // Sculpted dark-wood cathedral mullions inside the arched attic window!
    addBox(root, 0.22, 3.8, 0.09, xPos, ATTIC_Y + 2.55, 0, darkWoodMat)
    addBox(root, 0.22, 3.2, 0.08, xPos, ATTIC_Y + 2.25, -1.05, darkWoodMat)
    addBox(root, 0.22, 3.2, 0.08, xPos, ATTIC_Y + 2.25, 1.05, darkWoodMat)
    addBox(root, 0.22, 0.09, 4.2, xPos, ATTIC_Y + 2.35, 0, darkWoodMat)
    addBox(root, 0.22, 0.08, 4.2, xPos, ATTIC_Y + 1.48, 0, darkWoodMat)
    // Diagonal rose spokes inside upper arch
    addBox(root, 0.18, 2.1, 0.07, xPos, ATTIC_Y + 3.08, 0.72, darkWoodMat, { rx: 0.72 })
    addBox(root, 0.18, 2.1, 0.07, xPos, ATTIC_Y + 3.08, -0.72, darkWoodMat, { rx: -0.72 })
  }
  buildAtticGable(10)
  buildAtticGable(-10)

  // Pitched roof slopes (ridge along X at Z=0, Y=12.2; eaves at Z=±7.4, Y=6.85)
  const rise = ROOF_PEAK_Y - 6.85
  const run = 7.4
  const slopeLen = Math.hypot(rise, run)
  const roofPitch = Math.atan2(rise, run) // ~0.626 rad

  // +Z Back Roof Slope (solid)
  const backRoof = new T.Mesh(new T.BoxGeometry(21.0, 0.26, slopeLen), roofMat)
  backRoof.position.set(0, (ROOF_PEAK_Y + 6.85) * 0.5, run * 0.5)
  backRoof.rotation.x = roofPitch
  backRoof.castShadow = true
  backRoof.receiveShadow = true
  root.add(backRoof)

  // -Z Sun-Facing Front Roof Slope with 3 Skylight Cutouts!
  const frontRoofGroup = new T.Group()
  frontRoofGroup.position.set(0, (ROOF_PEAK_Y + 6.85) * 0.5, -run * 0.5)
  frontRoofGroup.rotation.x = -roofPitch
  root.add(frontRoofGroup)

  const skylights = [
    { u0: -6.2, u1: -3.4, v0: -1.35, v1: 1.35 },
    { u0: -1.4, u1: 1.4, v0: -1.35, v1: 1.35 },
    { u0: 3.4, u1: 6.2, v0: -1.35, v1: 1.35 },
  ]
  const addRoofPatch = (x0, x1, v0, v1) => {
    const dx = x1 - x0
    const dv = v1 - v0
    if (dx <= 0.02 || dv <= 0.02) return
    addBox(frontRoofGroup, dx, 0.26, dv, (x0 + x1) * 0.5, 0, (v0 + v1) * 0.5, roofMat)
  }
  let rxCursor = -10.5
  const halfS = slopeLen * 0.5
  for (const sk of skylights) {
    addRoofPatch(rxCursor, sk.u0, -halfS, halfS)
    addRoofPatch(sk.u0, sk.u1, -halfS, sk.v0)
    addRoofPatch(sk.u0, sk.u1, sk.v1, halfS)
    // Skylight timber curb + cross mullion bars
    const xc = (sk.u0 + sk.u1) * 0.5
    const vc = (sk.v0 + sk.v1) * 0.5
    addBox(frontRoofGroup, sk.u1 - sk.u0, 0.34, 0.1, xc, 0.02, sk.v0, darkWoodMat)
    addBox(frontRoofGroup, sk.u1 - sk.u0, 0.34, 0.1, xc, 0.02, sk.v1, darkWoodMat)
    addBox(frontRoofGroup, 0.1, 0.34, sk.v1 - sk.v0, sk.u0, 0.02, vc, darkWoodMat)
    addBox(frontRoofGroup, 0.1, 0.34, sk.v1 - sk.v0, sk.u1, 0.02, vc, darkWoodMat)
    addBox(frontRoofGroup, 0.07, 0.16, sk.v1 - sk.v0, xc, 0, vc, darkWoodMat)
    addBox(frontRoofGroup, sk.u1 - sk.u0, 0.16, 0.07, xc, 0, vc, darkWoodMat)
    rxCursor = sk.u1
  }
  addRoofPatch(rxCursor, 10.5, -halfS, halfS)

  // Solid timber attic knee-wall eave beams sealing the floor-to-roof junction 100% light-tight!
  addBox(root, 20.6, 0.68, 0.55, 0, ATTIC_Y + 0.22, -6.92, darkWoodMat)
  addBox(root, 20.6, 0.68, 0.55, 0, ATTIC_Y + 0.22, 6.92, darkWoodMat)

  // Attic Exposed Timber A-Frame Rafters & Ridge Beam (cleanly framing the gable rose window)
  addBox(root, 20.2, 0.26, 0.24, 0, ROOF_PEAK_Y - 0.24, 0, darkWoodMat)
  for (const x of [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5]) {
    addBox(root, 0.18, 0.22, slopeLen - 0.6, x, (ROOF_PEAK_Y + 6.85) * 0.5 - 0.18, -run * 0.5, darkWoodMat, { rx: -roofPitch })
    addBox(root, 0.18, 0.22, slopeLen - 0.6, x, (ROOF_PEAK_Y + 6.85) * 0.5 - 0.18, run * 0.5, darkWoodMat, { rx: roofPitch })
    addBox(root, 0.16, 0.16, 5.2, x, 10.25, 0, darkWoodMat)
  }

  // =========================================================================
  // 3) CONNECTED MULTI-STORY STAIRCASES
  // =========================================================================
  addStaircase(root, {
    xCenter: -8.5,
    width: 1.9,
    zStart: 2.0,
    zEnd: 6.4,
    yStart: BASEMENT_Y,
    yEnd: GROUND_Y,
    steps: 14,
    woodMat: darkWoodMat,
    railMat: ironMat,
  })
  addStaircase(root, {
    xCenter: 1.3,
    width: 1.9,
    zStart: 2.0,
    zEnd: 6.4,
    yStart: GROUND_Y,
    yEnd: UPPER_Y,
    steps: 15,
    woodMat: warmOakMat,
    railMat: darkWoodMat,
  })
  addStaircase(root, {
    xCenter: -8.5,
    width: 1.9,
    zStart: 2.0,
    zEnd: 6.4,
    yStart: UPPER_Y,
    yEnd: ATTIC_Y,
    steps: 14,
    woodMat: darkWoodMat,
    railMat: darkWoodMat,
  })

  // =========================================================================
  // 4) ROOM-BY-ROOM REALISTIC FURNITURE & ARCHITECTURAL PROPS
  // =========================================================================
  const interiorLights = []
  const addWarmLampLight = (x, y, z, distance = 11, maxIntensity = 2.4) => {
    const pl = new T.PointLight(0xffbe74, 0.2, distance, 1.8)
    pl.position.set(x, y, z)
    root.add(pl)
    interiorLights.push({ light: pl, maxIntensity })
  }

  // --- A. LIVING ROOM (X: -10..+3, Z: -7..+7, Y: 0) ---
  // Area rug centered under seating group
  addBox(root, 6.2, 0.025, 4.4, -3.5, 0.015, -0.8, rugMat, { cast: false })
  // L-shaped linen sofa facing the sunlit front windows & fireplace
  addBox(root, 4.2, 0.42, 1.05, -3.6, 0.25, 1.1, linenMat) // Main base
  addBox(root, 4.2, 0.52, 0.24, -3.6, 0.72, 1.5, linenMat) // Backrest
  addBox(root, 0.24, 0.65, 1.05, -5.6, 0.38, 1.1, linenMat) // Left arm
  addBox(root, 0.24, 0.65, 1.05, -1.6, 0.38, 1.1, linenMat) // Right arm
  // Chaise section extending toward -Z
  addBox(root, 1.1, 0.42, 1.5, -5.1, 0.25, -0.1, linenMat)
  // Throw pillows
  addBox(root, 0.48, 0.42, 0.18, -4.9, 0.68, 1.24, sageFabricMat, { ry: 0.2 })
  addBox(root, 0.48, 0.42, 0.18, -3.5, 0.68, 1.24, terracottaMat, { ry: -0.12 })
  addBox(root, 0.48, 0.42, 0.18, -2.2, 0.68, 1.24, sageFabricMat, { ry: -0.25 })

  // Solid walnut coffee table + ceramic vase + hardcover book
  addBox(root, 1.9, 0.08, 1.05, -3.2, 0.42, -1.0, darkWoodMat)
  for (const [lx, lz] of [[-0.8, -0.4], [0.8, -0.4], [-0.8, 0.4], [0.8, 0.4]]) {
    addBox(root, 0.07, 0.4, 0.07, -3.2 + lx, 0.2, -1.0 + lz, ironMat)
  }
  const vase = new T.Mesh(new T.CylinderGeometry(0.08, 0.14, 0.34, 12), porcelainMat)
  vase.position.set(-2.75, 0.62, -1.05)
  vase.castShadow = true
  root.add(vase)
  addBox(root, 0.36, 0.05, 0.26, -3.65, 0.485, -0.95, terracottaMat, { ry: 0.22 })

  // Cozy Lounge Accent Chair near window
  addBox(root, 0.95, 0.38, 0.9, -0.8, 0.24, -2.6, leatherMat, { ry: -0.5 })
  addBox(root, 0.95, 0.56, 0.22, -0.62, 0.68, -2.92, leatherMat, { ry: -0.5 })

  // Modern Hearth / Fireplace & Floor-to-Ceiling Bookshelf on +Z wall
  addBox(root, 2.8, 3.5, 0.65, -3.6, 1.75, 6.52, concreteMat)
  addBox(root, 1.5, 0.72, 0.52, -3.6, 0.56, 6.32, ironMat)
  addBox(root, 1.2, 0.22, 0.28, -3.6, 0.42, 6.26, fireGlowMat, { cast: false })
  addBox(root, 3.0, 0.1, 0.76, -3.6, 1.28, 6.52, warmOakMat) // Mantel
  // Tall wooden bookcase beside fireplace
  addBox(root, 2.2, 2.8, 0.42, -0.6, 1.4, 6.62, warmOakMat)
  for (let sh = 0; sh < 5; sh++) {
    const sy = 0.45 + sh * 0.54
    addBox(root, 2.05, 0.05, 0.38, -0.6, sy, 6.58, darkWoodMat)
    // Colored book clusters
    for (let b = 0; b < 5; b++) {
      const bm = b % 3 === 0 ? terracottaMat : b % 3 === 1 ? sageFabricMat : leatherMat
      addBox(root, 0.24, 0.32 + (b % 2) * 0.08, 0.24, -1.35 + b * 0.38, sy + 0.2, 6.55, bm)
    }
  }

  // Potted Indoor Monstera/Fiddle Plants catching the window rays!
  const addIndoorPlant = (x, y, z, scale = 1) => {
    const pot = new T.Mesh(new T.CylinderGeometry(0.28 * scale, 0.2 * scale, 0.44 * scale, 10), terracottaMat)
    pot.position.set(x, y + 0.22 * scale, z)
    pot.castShadow = true
    root.add(pot)
    const stem = new T.Mesh(new T.CylinderGeometry(0.03 * scale, 0.045 * scale, 1.15 * scale, 6), darkWoodMat)
    stem.position.set(x, y + 0.9 * scale, z)
    stem.castShadow = true
    root.add(stem)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const leaf = new T.Mesh(new T.DodecahedronGeometry(0.28 * scale, 0), plantLeafMat)
      leaf.scale.set(1.25, 0.65, 1.0)
      leaf.position.set(
        x + Math.cos(a) * 0.34 * scale,
        y + (1.18 + (i % 2) * 0.26) * scale,
        z + Math.sin(a) * 0.34 * scale,
      )
      leaf.castShadow = true
      root.add(leaf)
    }
  }
  addIndoorPlant(-8.2, GROUND_Y, -5.6, 1.15)
  addIndoorPlant(1.6, GROUND_Y, -5.8, 1.0)

  // Living Room Arched Floor Lamp (tucked cleanly beside sofa without blocking front window)
  addBox(root, 0.4, 0.05, 0.4, -7.2, 0.03, 1.5, ironMat)
  addBox(root, 0.05, 2.05, 0.05, -7.2, 1.05, 1.5, ironMat)
  const lrBulb = new T.Mesh(new T.SphereGeometry(0.18, 12, 10), lampGlowMat)
  lrBulb.position.set(-7.0, 2.05, 1.4)
  root.add(lrBulb)
  addWarmLampLight(-5.4, 2.2, 0.8, 13, 2.4)

  // --- B. BATHROOM (X: +3..+10, Z: -7..+7, Y: 0) ---
  // Half-height ceramic wainscoting on interior bathroom walls
  addBox(root, 0.05, 1.6, 13.7, 3.14, 0.8, 0, tileMat, { cast: false })
  // Freestanding sculptural oval soaking bathtub directly in the golden +X & -Z sunbeams!
  const tubGroup = new T.Group()
  tubGroup.position.set(7.6, GROUND_Y, -2.5)
  root.add(tubGroup)
  const tubOuter = new T.Mesh(new T.CylinderGeometry(1.05, 0.86, 0.72, 24), porcelainMat)
  tubOuter.scale.set(0.88, 1, 1.55)
  tubOuter.position.y = 0.36
  tubOuter.castShadow = true
  tubOuter.receiveShadow = true
  tubGroup.add(tubOuter)
  // Shimmering reflective bath water inside the tub!
  const bathWaterMat = new T.MeshStandardNodeMaterial({ roughness: 0.08, metalness: 0.1 })
  const bwPos = positionWorld
  const bRip = mx_noise_float(vec3(bwPos.x.mul(4.5), bwPos.z.mul(4.5), clock.mul(0.8)))
  const bFres = smoothstep(0.0, 0.9, float(1).sub(cameraPosition.sub(bwPos).normalize().y.abs())).pow(2.0)
  bathWaterMat.colorNode = mix(color(0x5da4a8), mix(skyZenith, skyHorizon, 0.55), bFres.mul(0.7)).add(
    warmth.mul(bRip.max(0)).mul(daylight).mul(0.25),
  )
  const bathWater = new T.Mesh(new T.CylinderGeometry(0.92, 0.86, 0.06, 20), bathWaterMat)
  bathWater.scale.set(0.84, 1, 1.48)
  bathWater.position.y = 0.68
  bathWater.receiveShadow = true
  tubGroup.add(bathWater)
  // Chrome freestanding tub filler faucet
  addBox(root, 0.06, 0.96, 0.06, 6.45, 0.48, -2.5, chromeMat)
  addBox(root, 0.32, 0.05, 0.05, 6.62, 0.94, -2.5, chromeMat)

  // Floating Oak Double Vanity + Porcelain Basins + Backlit Mirror on X=3.2 wall
  addBox(root, 0.68, 0.52, 3.2, 3.52, 0.76, -1.6, warmOakMat)
  addBox(root, 0.72, 0.06, 3.28, 3.52, 1.04, -1.6, porcelainMat)
  for (const bz of [-2.45, -0.75]) {
    const basin = new T.Mesh(new T.CylinderGeometry(0.28, 0.22, 0.16, 14), porcelainMat)
    basin.position.set(3.54, 1.14, bz)
    basin.castShadow = true
    root.add(basin)
    addBox(root, 0.04, 0.24, 0.04, 3.28, 1.18, bz, chromeMat)
  }
  // Sleek vanity mirror + glowing backlit rim
  addBox(root, 0.05, 1.22, 2.75, 3.16, 2.02, -1.6, chromeMat)
  addBox(root, 0.04, 0.08, 2.6, 3.2, 2.68, -1.6, lampGlowMat, { cast: false })
  addWarmLampLight(4.4, 2.4, -1.5, 10, 2.1)

  // Walk-In Glass Shower Enclosure (back-right corner X: 7.4..9.8, Z: 3.4..6.7)
  addBox(root, 2.4, 0.08, 3.2, 8.6, 0.04, 5.1, tileMat)
  addBox(root, 0.06, 2.45, 3.1, 7.4, 1.25, 5.1, glassMat, { cast: false, recv: false })
  addBox(root, 0.06, 2.45, 0.06, 7.4, 1.25, 3.55, ironMat)
  addBox(root, 0.06, 2.45, 0.06, 7.4, 1.25, 6.65, ironMat)
  addBox(root, 0.42, 0.06, 0.42, 8.75, 2.52, 5.1, chromeMat) // Rainfall showerhead
  // Wooden spa stool + rolled towels + bamboo planter
  addBox(root, 0.5, 0.48, 0.42, 6.2, 0.24, -0.6, warmOakMat)
  addBox(root, 0.36, 0.14, 0.28, 6.2, 0.55, -0.6, linenMat)
  addIndoorPlant(8.8, GROUND_Y, -5.6, 0.95)

  // --- C. MASTER BEDROOM (X: -10..+10, Z: -7..+7, Y: 3.6) ---
  // Woven rug under king bed
  addBox(root, 6.4, 0.025, 5.4, 2.6, UPPER_Y + 0.015, -0.8, rugMat, { cast: false })
  // King-size oak platform bed positioned so +X shutter rays fall diagonally across the duvet!
  addBox(root, 2.65, 0.32, 3.05, 2.8, UPPER_Y + 0.18, -0.6, warmOakMat) // Platform
  addBox(root, 2.45, 0.34, 2.75, 2.8, UPPER_Y + 0.48, -0.5, linenMat) // Mattress & duvet
  addBox(root, 2.48, 0.09, 1.25, 2.8, UPPER_Y + 0.68, -1.2, sageFabricMat) // Folded throw blanket
  addBox(root, 2.76, 0.94, 0.18, 2.8, UPPER_Y + 0.62, 0.96, warmOakMat) // Warm oak headboard
  for (const px of [2.15, 3.45]) {
    addBox(root, 0.85, 0.22, 0.48, px, UPPER_Y + 0.74, 0.54, linenMat)
    addBox(root, 0.65, 0.18, 0.32, px, UPPER_Y + 0.82, 0.32, sageFabricMat)
  }
  // Upper-floor stairwell timber guardrail around Ground->Upper opening (X: 0.2..2.4, Z: 1.8..6.6)
  addBox(root, 0.07, 0.95, 4.9, 0.18, UPPER_Y + 0.48, 4.2, darkWoodMat)
  addBox(root, 2.3, 0.95, 0.07, 1.3, UPPER_Y + 0.48, 1.78, darkWoodMat)
  addBox(root, 0.07, 0.95, 4.9, 2.42, UPPER_Y + 0.48, 4.2, darkWoodMat)
  // Twin Nightstands + glowing bedside lamps
  for (const nx of [0.95, 4.65]) {
    addBox(root, 0.68, 0.56, 0.56, nx, UPPER_Y + 0.28, 0.72, warmOakMat)
    addBox(root, 0.08, 0.26, 0.08, nx, UPPER_Y + 0.68, 0.72, terracottaMat)
    const shade = new T.Mesh(new T.CylinderGeometry(0.14, 0.2, 0.26, 12), lampGlowMat)
    shade.position.set(nx, UPPER_Y + 0.92, 0.72)
    root.add(shade)
  }
  addWarmLampLight(2.8, UPPER_Y + 2.2, 0.2, 13, 2.5)

  // Sunlit Writing Desk + Chair facing -Z gallery window
  addBox(root, 2.2, 0.08, 0.86, -4.6, UPPER_Y + 0.76, -5.5, warmOakMat)
  for (const lx of [-5.55, -3.65]) {
    addBox(root, 0.07, 0.74, 0.72, lx, UPPER_Y + 0.37, -5.5, darkWoodMat)
  }
  addBox(root, 0.58, 0.46, 0.54, -4.6, UPPER_Y + 0.24, -4.55, leatherMat)
  addBox(root, 0.58, 0.46, 0.12, -4.6, UPPER_Y + 0.66, -4.3, leatherMat)
  // Oak Wardrobe Closet along +Z wall
  addBox(root, 2.8, 2.55, 0.72, -3.4, UPPER_Y + 1.28, 6.45, warmOakMat)
  addBox(root, 0.05, 2.45, 0.06, -3.4, UPPER_Y + 1.28, 6.08, darkWoodMat)
  // Sheer curtains framing the bedroom windows + indoor olive plant
  for (const cx of [7.8, 0.8, -1.6, -7.8]) {
    addBox(root, 0.42, 2.65, 0.18, cx, UPPER_Y + 1.75, -6.72, linenMat, { cast: false })
  }
  addIndoorPlant(8.2, UPPER_Y, -5.4, 1.1)
  addIndoorPlant(-8.2, UPPER_Y, -5.4, 0.95)

  // --- D. ATTIC / LOTENG (X: -10..+10, Z: -7..+7, Y: 7.0..12.2) ---
  // Dusty vintage rug in the center of the golden cathedral sunbeam!
  addBox(root, 5.2, 0.025, 3.6, 1.2, ATTIC_Y + 0.015, 0, rugMat, { cast: false })
  // Cozy Leather Reading Armchair + Side Table + Brass Floor Lamp bathed in gable window rays
  addBox(root, 1.05, 0.42, 1.0, -0.6, ATTIC_Y + 0.24, -0.3, leatherMat, { ry: 0.42 })
  addBox(root, 1.05, 0.68, 0.24, -1.0, ATTIC_Y + 0.72, -0.5, leatherMat, { ry: 0.42 })
  addBox(root, 0.65, 0.54, 0.65, 0.6, ATTIC_Y + 0.27, -1.25, darkWoodMat)
  // Hanging warm vintage Edison pendant bulb from the ridge beam
  addBox(root, 0.03, 1.35, 0.03, 1.0, ROOF_PEAK_Y - 0.95, 0, ironMat)
  const atticBulb = new T.Mesh(new T.SphereGeometry(0.14, 10, 8), lampGlowMat)
  atticBulb.position.set(1.0, ROOF_PEAK_Y - 1.68, 0)
  root.add(atticBulb)
  addWarmLampLight(1.0, ATTIC_Y + 2.8, 0, 14, 2.3)

  // Vintage Wooden Storage Crates, Steamer Trunk, Stacked Books & Leaning Frames!
  const crates = [
    [4.4, -2.2, 1.15, 0.85, 0.95, 0.18],
    [4.6, -2.1, 0.78, 0.62, 0.72, -0.22], // stacked on top (handled below)
    [5.6, 2.3, 1.3, 0.72, 0.88, -0.14],
    [3.8, 2.6, 0.85, 0.85, 0.85, 0.3],
    [-4.2, -2.4, 1.25, 0.78, 0.82, 0.1],
    [-2.8, 2.5, 1.05, 0.9, 0.9, -0.25],
    [6.8, -1.6, 0.9, 0.68, 0.85, 0.42],
  ]
  crates.forEach(([cx, cz, w, h, d, ry], idx) => {
    const yBase = idx === 1 ? ATTIC_Y + 0.85 + h * 0.5 : ATTIC_Y + h * 0.5
    addBox(root, w, h, d, cx, yBase, cz, idx % 2 === 0 ? warmOakMat : darkWoodMat, { ry })
  })
  // Tall wooden attic bookshelves & leaning canvas art
  addBox(root, 2.2, 2.2, 0.48, 1.8, ATTIC_Y + 1.1, 3.6, darkWoodMat)
  addBox(root, 1.2, 1.5, 0.08, 3.5, ATTIC_Y + 0.78, 3.1, warmOakMat, { rx: -0.2, ry: -0.35 })

  // --- E. BASEMENT / RUANG BAWAH TANAH (X: -10..+10, Z: -7..+7, Y: -3.4..0.0) ---
  // Exposed Basement Ceiling Timber Joists & Metallic Overhead Pipes (slice cellar rays even more!)
  for (let x = -8.5; x <= 8.5; x += 2.4) {
    addBox(root, 0.16, 0.24, 13.6, x, GROUND_Y - 0.36, 0, darkWoodMat)
  }
  addBox(root, 19.4, 0.1, 0.1, 0, GROUND_Y - 0.54, -4.2, chromeMat)
  addBox(root, 19.4, 0.08, 0.08, 0, GROUND_Y - 0.54, 2.8, ironMat)

  // Concrete Structural Support Pillars
  for (const [px, pz] of [[-2.5, -1.2], [3.6, -1.2], [3.6, 3.2]]) {
    addBox(root, 0.46, 3.4, 0.46, px, BASEMENT_Y + 1.7, pz, concreteMat)
  }

  // Carpenter's Heavy Timber Workbench under the -Z barred window wells!
  addBox(root, 3.6, 0.12, 1.05, 1.2, BASEMENT_Y + 0.92, -5.8, warmOakMat)
  for (const [lx, lz] of [[-1.65, -0.4], [1.65, -0.4], [-1.65, 0.4], [1.65, 0.4]]) {
    addBox(root, 0.1, 0.88, 0.1, 1.2 + lx, BASEMENT_Y + 0.44, -5.8 + lz, darkWoodMat)
  }
  addBox(root, 3.3, 0.07, 0.8, 1.2, BASEMENT_Y + 0.28, -5.8, darkWoodMat)
  addBox(root, 0.55, 0.38, 0.4, 0.3, BASEMENT_Y + 1.16, -5.8, ironMat) // Toolbox

  // Industrial Steel Storage Racks + Wooden Crates along +X / +Z corners
  for (const rz of [-4.2, 0.4, 4.2]) {
    addBox(root, 0.82, 2.2, 1.8, 8.9, BASEMENT_Y + 1.1, rz, ironMat, { cast: false })
    for (let s = 0; s < 3; s++) {
      addBox(root, 0.72, 0.46, 0.65, 8.9, BASEMENT_Y + 0.38 + s * 0.72, rz - 0.4, warmOakMat)
      addBox(root, 0.72, 0.42, 0.62, 8.9, BASEMENT_Y + 0.36 + s * 0.72, rz + 0.42, darkWoodMat)
    }
  }

  // Cozy Basement Media/Lounge Nook (leather sofa, wooden table & rug in center shaft)
  addBox(root, 4.6, 0.025, 3.4, 0.6, BASEMENT_Y + 0.015, 1.8, rugMat, { cast: false })
  addBox(root, 3.0, 0.42, 0.96, 0.6, BASEMENT_Y + 0.24, 3.2, leatherMat)
  addBox(root, 3.0, 0.54, 0.24, 0.6, BASEMENT_Y + 0.7, 3.58, leatherMat)
  addBox(root, 1.5, 0.42, 0.85, 0.6, BASEMENT_Y + 0.21, 1.4, darkWoodMat)

  // Hanging Industrial Cage Pendants
  for (const bx of [-2.4, 2.6]) {
    addBox(root, 0.03, 0.72, 0.03, bx, GROUND_Y - 0.62, 0.6, ironMat)
    const bBulb = new T.Mesh(new T.SphereGeometry(0.13, 10, 8), lampGlowMat)
    bBulb.position.set(bx, GROUND_Y - 1.02, 0.6)
    root.add(bBulb)
    addWarmLampLight(bx, BASEMENT_Y + 2.35, 0.6, 12, 2.2)
  }

  // =========================================================================
  // 5) EXTERIOR GARDEN, SUNKEN BASEMENT WINDOW WELLS & COURTYARD TREES
  // =========================================================================
  // Sunken concrete light-well moat outside +X and -Z basement windows so even low sunset sun enters freely!
  // Outer lawn is built in 4 watertight strips leaving a clean cutout X:[-10.1..13.8], Z:[-10.8..7.1]
  const grassMat = new T.MeshStandardMaterial({ color: 0x486238, roughness: 0.94 })
  addBox(root, 260, 0.4, 120, 0, -0.45, -70.8, grassMat, { cast: false }) // -Z beyond moat
  addBox(root, 260, 0.4, 120, 0, -0.45, 67.1, grassMat, { cast: false }) // +Z behind house
  addBox(root, 120, 0.4, 18.1, -70.1, -0.45, -1.8, grassMat, { cast: false }) // -X side lawn
  addBox(root, 120, 0.4, 18.1, 73.8, -0.45, -1.8, grassMat, { cast: false }) // +X beyond moat
  // Concrete sunken light-well floor at Y = -1.45 around +X and -Z basement windows
  addBox(root, 4.0, 0.2, 18.2, 11.9, -1.45, -1.8, concreteMat, { cast: false })
  addBox(root, 24.2, 0.2, 4.0, 1.8, -1.45, -8.9, concreteMat, { cast: false })

  // Courtyard Trees outside the windows (cast realistic organic dappled foliage shadows!)
  const trunkMat = new T.MeshStandardMaterial({ color: 0x4a382b, roughness: 0.92 })
  const canopyMat = new T.MeshStandardMaterial({ color: 0x3b5830, roughness: 0.86 })
  const trunkGeo = new T.CylinderGeometry(0.2, 0.36, 4.8, 7)
  const canopyGeo = new T.DodecahedronGeometry(2.4, 1)
  const treeCoords = []
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2 + (rand() - 0.5) * 0.18
    const r = 17 + rand() * 34
    const tx = Math.cos(a) * r
    const tz = Math.sin(a) * r
    if (Math.abs(tx) < 13.5 && Math.abs(tz) < 11.5) continue
    treeCoords.push([tx, tz, 0.8 + rand() * 0.85])
  }
  const trunks = new T.InstancedMesh(trunkGeo, trunkMat, treeCoords.length)
  const canopies = new T.InstancedMesh(canopyGeo, canopyMat, treeCoords.length)
  trunks.castShadow = true
  canopies.castShadow = true
  canopies.receiveShadow = true
  const dummy = new T.Object3D()
  treeCoords.forEach(([tx, tz, s], idx) => {
    dummy.position.set(tx, 2.1 * s - 0.25, tz)
    dummy.scale.set(s, s, s)
    dummy.rotation.y = rand() * Math.PI * 2
    dummy.updateMatrix()
    trunks.setMatrixAt(idx, dummy.matrix)
    dummy.position.set(tx, 5.4 * s - 0.25, tz)
    dummy.scale.set(s * 1.15, s * 1.25, s * 1.15)
    dummy.updateMatrix()
    canopies.setMatrixAt(idx, dummy.matrix)
  })
  trunks.instanceMatrix.needsUpdate = true
  canopies.instanceMatrix.needsUpdate = true
  root.add(trunks, canopies)

  // =========================================================================
  // 6) FLOATING GOLDEN INDOOR DUST MOTES (soft round glowing pollen specks)
  // =========================================================================
  const moteCount = 320
  const moteGeo = new T.CircleGeometry(0.015, 8)
  const moteMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
  })
  const moteDist = cameraPosition.sub(positionWorld).length()
  const moteNearFade = smoothstep(1.2, 3.0, moteDist)
  const moteAlpha = float(0.32)
    .mul(moteNearFade)
    .mul(daylight.mul(0.85).add(0.15))
  moteMat.colorNode = mix(warmth, color(0xfff1cc), 0.4).mul(moteAlpha)
  moteMat.opacityNode = moteAlpha
  const motes = new T.InstancedMesh(moteGeo, moteMat, moteCount)
  const moteData = []
  for (let i = 0; i < moteCount; i++) {
    const mx = (rand() - 0.5) * 18.2
    const mz = (rand() - 0.5) * 12.2
    const levelPick = i % 5
    const my =
      levelPick === 0
        ? BASEMENT_Y + 0.5 + rand() * 2.5
        : levelPick === 1 || levelPick === 2
          ? GROUND_Y + 0.5 + rand() * 2.7
          : levelPick === 3
            ? UPPER_Y + 0.5 + rand() * 2.6
            : ATTIC_Y + 0.6 + rand() * 3.6
    moteData.push({
      x: mx,
      y: my,
      z: mz,
      phase: rand() * Math.PI * 2,
      speed: 0.35 + rand() * 0.55,
    })
  }
  root.add(motes)

  // =========================================================================
  // 7) MULTI-STORY WALK HEIGHT & WALL COLLISION PHYSICS
  // =========================================================================
  function getHeight(x, z, currentFloorY = GROUND_Y) {
    // Stairwell 1: Basement (-3.4) <-> Living Room (0.0) at X ∈ [-9.6, -7.4], Z ∈ [1.8, 6.6]
    if (x >= -9.6 && x <= -7.4 && z >= 1.8 && z <= 6.6 && currentFloorY < 1.8) {
      const f = T.MathUtils.clamp((z - 2.0) / 4.4, 0, 1)
      return T.MathUtils.lerp(BASEMENT_Y, GROUND_Y, f)
    }
    // Stairwell 2: Living Room (0.0) <-> Bedroom (3.6) at X ∈ [0.2, 2.4], Z ∈ [1.8, 6.6]
    if (x >= 0.2 && x <= 2.4 && z >= 1.8 && z <= 6.6 && currentFloorY >= -1.2 && currentFloorY < 5.3) {
      const f = T.MathUtils.clamp((z - 2.0) / 4.4, 0, 1)
      return T.MathUtils.lerp(GROUND_Y, UPPER_Y, f)
    }
    // Stairwell 3: Bedroom (3.6) <-> Attic (7.0) at X ∈ [-9.6, -7.4], Z ∈ [1.8, 6.6]
    if (x >= -9.6 && x <= -7.4 && z >= 1.8 && z <= 6.6 && currentFloorY >= 2.0) {
      const f = T.MathUtils.clamp((z - 2.0) / 4.4, 0, 1)
      return T.MathUtils.lerp(UPPER_Y, ATTIC_Y, f)
    }

    const levels = [BASEMENT_Y, GROUND_Y, UPPER_Y, ATTIC_Y]
    let best = levels[0]
    let bestDist = Infinity
    for (const ly of levels) {
      const d = Math.abs(ly - currentFloorY)
      if (d < bestDist) {
        bestDist = d
        best = ly
      }
    }
    return best
  }

  function clampWalk(pos, prevPos) {
    const floorY = pos.y - 1.62
    const maxZ = floorY > 5.8 ? 4.8 : 6.45
    const minZ = floorY > 5.8 ? -4.8 : -6.45
    pos.x = T.MathUtils.clamp(pos.x, -9.45, 9.45)
    pos.z = T.MathUtils.clamp(pos.z, minZ, maxZ)

    // Ground Floor Partition Wall between Living Room & Bathroom at X = 3.0 (open doorway at Z ∈ [3.15, 5.05])
    if (floorY > -1.0 && floorY < 2.6) {
      const inDoor = pos.z >= 3.15 && pos.z <= 5.05
      if (!inDoor && Math.abs(pos.x - 3.0) < 0.36) {
        pos.x = prevPos.x < 3.0 ? 2.62 : 3.38
      }
    }
  }

  // =========================================================================
  // 8) 5 CURATED ROOM VISTAS, CINEMATIC ROOM SHOTS & INDOOR WORLD BEAMS
  // =========================================================================
  const vistas = [
    {
      name: 'Living Room',
      pos: [-6.1, 1.72, 4.7],
      target: [-0.2, 1.48, -4.4],
    },
    {
      name: 'Bedroom',
      pos: [-2.6, 5.32, -4.8],
      target: [5.2, 4.75, 0.3],
    },
    {
      name: 'Bathroom',
      pos: [4.25, 1.72, 5.2],
      target: [7.6, 1.38, -2.5],
    },
    {
      name: 'Attic',
      pos: [-6.2, 8.85, 1.2],
      target: [8.8, 9.1, -0.2],
    },
    {
      name: 'Basement',
      pos: [-5.6, -1.65, 4.2],
      target: [7.6, -1.75, -2.4],
    },
  ]

  // Architectural slow dolly shots through every single room (zero wall clipping!)
  const cinematicShots = [
    {
      fromPos: [-6.5, 1.76, 4.9],
      toPos: [-4.4, 1.62, 3.5],
      fromLook: [-1.2, 1.35, -5.2],
      toLook: [0.8, 1.4, -4.4],
      duration: 8.5,
    },
    {
      fromPos: [-5.2, 5.35, 4.8],
      toPos: [-1.8, 5.2, 3.8],
      fromLook: [4.8, 4.72, -1.4],
      toLook: [6.8, 4.92, -2.6],
      duration: 8.5,
    },
    {
      fromPos: [4.2, 1.75, 4.8],
      toPos: [5.2, 1.65, 2.2],
      fromLook: [8.4, 1.32, -2.8],
      toLook: [8.8, 1.48, -3.4],
      duration: 8.5,
    },
    {
      fromPos: [-7.2, 8.95, 2.2],
      toPos: [-2.4, 8.75, 0.9],
      fromLook: [8.6, 9.15, -0.2],
      toLook: [9.4, 9.2, -0.4],
      duration: 8.5,
    },
    {
      fromPos: [-6.2, -1.58, 4.4],
      toPos: [-2.2, -1.72, 2.8],
      fromLook: [7.2, -1.75, -2.2],
      toLook: [8.6, -1.6, -3.2],
      duration: 8.5,
    },
  ]

  // 3D Volumetric Indoor Window Shafts (anchored right inside every room's sunlit window apertures!)
  const beamAnchors = [
    // Living Room panoramic front & side shafts
    { x: -5.4, y: 1.55, z: -4.2, width: 3.6, length: 9.5, strength: 1.0, dir: [0.45, 0.55, -0.7] },
    { x: -0.6, y: 1.55, z: -4.1, width: 3.4, length: 9.2, strength: 1.0, dir: [0.45, 0.55, -0.7] },
    // Bathroom louvered spa window shafts across the soaking tub
    { x: 7.4, y: 1.75, z: -1.6, width: 3.2, length: 8.5, strength: 1.05, dir: [0.8, 0.48, -0.35] },
    // Bedroom shuttered shafts sweeping across the king bed
    { x: 5.8, y: 5.25, z: -1.1, width: 3.8, length: 10.0, strength: 1.05, dir: [0.8, 0.46, -0.38] },
    { x: -3.8, y: 5.25, z: -4.0, width: 3.5, length: 9.0, strength: 0.9, dir: [0.35, 0.58, -0.72] },
    // Attic cathedral gable rose-window shaft + roof skylight curtains!
    { x: 4.5, y: 9.15, z: 0.0, width: 4.4, length: 14.5, strength: 1.18, dir: [0.88, 0.38, -0.25] },
    { x: -1.2, y: 9.35, z: -1.8, width: 2.8, length: 8.6, strength: 0.95, dir: [0.22, 0.85, -0.45] },
    // Basement high barred cellar window well diagonal shafts!
    { x: 6.4, y: -1.35, z: -2.4, width: 2.4, length: 8.8, strength: 1.15, dir: [0.82, 0.48, -0.32] },
    { x: 5.8, y: -1.35, z: 1.4, width: 2.4, length: 8.8, strength: 1.1, dir: [0.82, 0.48, -0.32] },
    { x: -0.6, y: -1.35, z: -4.2, width: 2.4, length: 8.6, strength: 1.0, dir: [0.32, 0.52, -0.78] },
  ]

  let elapsed = 0
  const mDummy = new T.Object3D()
  function update(dt) {
    elapsed += dt
    // Update cozy interior night lamps + subtle warm sunlit bounce during day
    const lv = lamps.value
    const bounce = daylight.value * 0.42
    for (const item of interiorLights) {
      item.light.intensity = bounce + lv * item.maxIntensity
    }
    // Gentle drifting indoor golden dust motes
    for (let i = 0; i < moteCount; i++) {
      const m = moteData[i]
      const ph = m.phase + elapsed * m.speed
      mDummy.position.set(
        m.x + Math.sin(ph * 0.7) * 0.25,
        m.y + Math.cos(ph * 0.55) * 0.18,
        m.z + Math.cos(ph * 0.63) * 0.25,
      )
      mDummy.rotation.set(ph * 0.4, ph * 0.6, 0)
      mDummy.updateMatrix()
      motes.setMatrixAt(i, mDummy.matrix)
    }
    motes.instanceMatrix.needsUpdate = true
  }

  return {
    id: 'house',
    label: 'House',
    isIndoor: true,
    eyeHeight: 1.62,
    walkSpeed: 4.6,
    minGroundY: -6,
    walkBounds: { minX: -9.45, maxX: 9.45, minZ: -6.45, maxZ: 6.45 },
    root,
    getHeight,
    clampWalk,
    vistas,
    cinematicShots,
    cinematicPath: [],
    cinematicLook: [],
    spawn: [-6.4, 1.62, 4.4],
    spawnYaw: -0.52,
    beamAnchors,
    update,
  }
}
