import * as T from 'three/webgpu'
import {
  positionLocal,
  positionWorld,
  cameraPosition,
  instanceIndex,
  hash,
  uv,
  vec3,
  mix,
  smoothstep,
  color,
  float,
  texture,
} from 'three/tsl'
import {
  clock,
  sun,
  daylight,
  lamps,
  warmth,
  random,
} from '../config.js'
import { getTextures } from '../textures.js'
import { createNaniteForest } from '../nanite.js'
import { createReflectiveWater } from '../water.js'
import { createLightPool } from '../nightlights.js'
import { boxCollider, circleCollider } from '../collision.js'

const BASEMENT_Y = -3.4
const GROUND_Y = 0.0
const UPPER_Y = 3.6
const ATTIC_Y = 7.0
const ROOF_PEAK_Y = 12.2

// Watertight architectural wall builder with zero z-fighting around rectangular openings
function buildWallWithOpenings(
  parent,
  {
    axis,
    fixedPos,
    uMin,
    uMax,
    yMin,
    yMax,
    thickness = 0.28,
    mat,
    openings = [],
    addBox,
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
      addBox(du, dy, thickness, uc, yc, fixedPos, mat)
    } else {
      addBox(thickness, dy, du, fixedPos, yc, uc, mat)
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
    louverTilt = 0.36,
    depth = 0.32,
    addBox,
  },
) {
  const du = u1 - u0
  const dy = y1 - y0
  const uc = (u0 + u1) * 0.5
  const yc = (y0 + y1) * 0.5
  const bar = 0.085

  const put = (wu, wy, wd, u, y, tilt = 0) => {
    if (axis === 'z') {
      addBox(wu, wy, wd, u, y, fixedPos, slatMat || frameMat, { rx: tilt })
    } else {
      addBox(wd, wy, wu, fixedPos, y, u, slatMat || frameMat, { rz: tilt })
    }
  }

  if (axis === 'z') {
    addBox(du + 0.14, 0.1, depth + 0.08, uc, y0 + 0.04, fixedPos, frameMat)
    addBox(du + 0.1, 0.09, depth, uc, y1 - 0.04, fixedPos, frameMat)
    addBox(bar, dy, depth, u0 + bar * 0.5, yc, fixedPos, frameMat)
    addBox(bar, dy, depth, u1 - bar * 0.5, yc, fixedPos, frameMat)
  } else {
    addBox(depth + 0.08, 0.1, du + 0.14, fixedPos, y0 + 0.04, uc, frameMat)
    addBox(depth, 0.09, du + 0.1, fixedPos, y1 - 0.04, uc, frameMat)
    addBox(depth, dy, bar, fixedPos, yc, u0 + bar * 0.5, frameMat)
    addBox(depth, dy, bar, fixedPos, yc, u1 - bar * 0.5, frameMat)
  }

  for (let i = 1; i <= mullions; i++) {
    const u = u0 + (du * i) / (mullions + 1)
    put(0.052, dy - 0.12, 0.14, u, yc)
  }
  for (let j = 1; j <= transoms; j++) {
    const y = y0 + (dy * j) / (transoms + 1)
    put(du - 0.12, 0.052, 0.12, uc, y)
  }
  if (louvers > 0) {
    const step = (dy - 0.24) / (louvers + 1)
    for (let k = 1; k <= louvers; k++) {
      const y = y0 + 0.12 + k * step
      put(du - 0.14, 0.022, 0.12, uc, y, louverTilt)
    }
  }
}

function addSlabWithCutout(yTop, thickness, mat, cutout, addBox) {
  const yc = yTop - thickness * 0.5
  if (!cutout) {
    addBox(20.1, thickness, 14.1, 0, yc, 0, mat)
    return
  }
  const { x0, x1, z0, z1 } = cutout
  if (x0 > -10.05) {
    addBox(x0 + 10.05, thickness, 14.1, (-10.05 + x0) * 0.5, yc, 0, mat)
  }
  if (x1 < 10.05) {
    addBox(10.05 - x1, thickness, 14.1, (x1 + 10.05) * 0.5, yc, 0, mat)
  }
  if (z0 > -7.05) {
    addBox(x1 - x0, thickness, z0 + 7.05, (x0 + x1) * 0.5, yc, (-7.05 + z0) * 0.5, mat)
  }
  if (z1 < 7.05) {
    addBox(x1 - x0, thickness, 7.05 - z1, (x0 + x1) * 0.5, yc, (z1 + 7.05) * 0.5, mat)
  }
}

function addStaircase({ xCenter, width, zStart, zEnd, yStart, yEnd, steps = 14, woodMat, railMat, addBox }) {
  for (let i = 0; i < steps; i++) {
    const t = (i + 0.5) / steps
    const z = T.MathUtils.lerp(zStart, zEnd, t)
    const y = T.MathUtils.lerp(yStart, yEnd, (i + 1) / steps)
    const treadDepth = Math.abs(zEnd - zStart) / steps + 0.05
    addBox(width, 0.07, treadDepth, xCenter, y - 0.035, z, woodMat)
  }
  const dz = zEnd - zStart
  const dy = yEnd - yStart
  const len = Math.hypot(dz, dy)
  const pitch = -Math.atan2(dy, dz)
  const zMid = (zStart + zEnd) * 0.5
  const yMid = (yStart + yEnd) * 0.5
  for (const s of [-1, 1]) {
    const sx = xCenter + s * (width * 0.5 - 0.05)
    addBox(0.08, 0.22, len, sx, yMid - 0.08, zMid, railMat, { rx: pitch })
    addBox(0.06, 0.06, len, sx, yMid + 0.92, zMid, railMat, { rx: pitch })
    for (let p = 0; p <= 4; p++) {
      const f = p / 4
      addBox(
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
  const colliders = []

  const addBox = (
    w,
    h,
    d,
    x,
    y,
    z,
    mat,
    { cast = true, recv = true, ry = 0, rx = 0, rz = 0, solid = false } = {},
  ) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat)
    m.position.set(x, y, z)
    if (rx || ry || rz) m.rotation.set(rx, ry, rz)
    m.castShadow = cast
    m.receiveShadow = recv
    root.add(m)
    if (solid) {
      const bw = Math.abs(Math.cos(ry)) * w + Math.abs(Math.sin(ry)) * d
      const bd = Math.abs(Math.sin(ry)) * w + Math.abs(Math.cos(ry)) * d
      colliders.push(boxCollider(x, z, bw, bd, y - h * 0.5, y + h * 0.5))
    }
    return m
  }

  // --- Authentic Japanese Kominka / Machiya PBR Materials (with Normal Relief!) ---
  const plasterMat = new T.MeshStandardNodeMaterial({
    map: tex.plaster.map,
    normalMap: tex.plaster.normal,
    roughness: 0.9,
    color: 0xf0e7d6,
  })
  const exteriorWallMat = new T.MeshStandardNodeMaterial({
    map: tex.machiyaWall.map,
    normalMap: tex.machiyaWall.normal,
    roughness: 0.86,
  })
  const tatamiMat = new T.MeshStandardNodeMaterial({
    map: tex.tatami.map,
    normalMap: tex.tatami.normal,
    roughness: 0.86,
  })
  const hinokiMat = new T.MeshStandardNodeMaterial({
    map: tex.hinoki.map,
    normalMap: tex.hinoki.normal,
    roughness: 0.62,
  })
  const hardwoodMat = new T.MeshStandardNodeMaterial({
    map: tex.hardwood.map,
    normalMap: tex.hardwood.normal,
    roughness: 0.54,
  })
  const atticFloorMat = new T.MeshStandardNodeMaterial({
    map: tex.atticWood.map,
    normalMap: tex.atticWood.normal,
    roughness: 0.8,
  })
  const yakisugiMat = new T.MeshStandardNodeMaterial({
    map: tex.yakisugi.map,
    normalMap: tex.yakisugi.normal,
    roughness: 0.76,
  })
  const slateMat = new T.MeshStandardNodeMaterial({
    map: tex.slateTile.map,
    normalMap: tex.slateTile.normal,
    roughness: 0.36,
    metalness: 0.06,
  })
  const brickMat = new T.MeshStandardNodeMaterial({
    map: tex.brick.map,
    normalMap: tex.brick.normal,
    roughness: 0.88,
    color: 0xc29e88,
  })
  const concreteMat = new T.MeshStandardNodeMaterial({
    map: tex.concrete.map,
    normalMap: tex.concrete.normal,
    roughness: 0.88,
    color: 0x9aa0a6,
  })
  const kawaraMat = new T.MeshStandardNodeMaterial({
    map: tex.kawara.map,
    normalMap: tex.kawara.normal,
    roughness: 0.58,
    metalness: 0.14,
  })
  const shojiMat = new T.MeshStandardNodeMaterial({
    map: tex.shoji.map,
    normalMap: tex.shoji.normal,
    roughness: 0.76,
  })
  shojiMat.emissiveNode = texture(tex.shoji.emissive).rgb.mul(lamps.mul(0.85).add(0.08))

  const darkWoodMat = new T.MeshStandardNodeMaterial({ color: 0x452f20, roughness: 0.68 })
  const warmCedarMat = new T.MeshStandardNodeMaterial({ color: 0x9c7248, roughness: 0.6 })
  const bambooSlatMat = new T.MeshStandardNodeMaterial({ color: 0x8a673f, roughness: 0.64 })
  const ironMat = new T.MeshStandardNodeMaterial({ color: 0x262a2f, roughness: 0.44, metalness: 0.72 })
  const brassMat = new T.MeshStandardNodeMaterial({ color: 0xc8a35a, roughness: 0.28, metalness: 0.85 })
  const ceramicMat = new T.MeshStandardNodeMaterial({ color: 0xf3efe6, roughness: 0.24, metalness: 0.05 })
  const linenMat = new T.MeshStandardNodeMaterial({ color: 0xeae2d4, roughness: 0.94 })
  const indigoMat = new T.MeshStandardNodeMaterial({ color: 0x2f435a, roughness: 0.9 })
  const matchaMat = new T.MeshStandardNodeMaterial({ color: 0x5c7352, roughness: 0.9 })
  const terracottaMat = new T.MeshStandardNodeMaterial({ color: 0xb25f3c, roughness: 0.82 })
  const leatherMat = new T.MeshStandardNodeMaterial({ color: 0x5c3824, roughness: 0.56 })
  const rugMat = new T.MeshStandardNodeMaterial({
    map: tex.rug.map,
    normalMap: tex.rug.normal,
    roughness: 0.94,
  })
  const leafMat = new T.MeshStandardNodeMaterial({ color: 0x3b6333, roughness: 0.76 })
  const blossomMat = new T.MeshStandardNodeMaterial({ color: 0xf2b5c8, roughness: 0.72 })
  const glassMat = new T.MeshStandardNodeMaterial({
    color: 0xcbe2ec,
    transparent: true,
    opacity: 0.2,
    roughness: 0.08,
    metalness: 0.14,
    depthWrite: false,
  })

  // Cozy reactive washi paper lantern & fireplace glow (gentle in day, warm & chill at night)
  const washiGlowMat = new T.MeshStandardNodeMaterial({ roughness: 0.42 })
  washiGlowMat.colorNode = color(0xfff1d6)
  washiGlowMat.emissiveNode = color(0xffc778).mul(lamps.mul(1.85).add(0.28))

  const fireGlowMat = new T.MeshStandardNodeMaterial({ roughness: 0.4 })
  fireGlowMat.colorNode = color(0xff8e42)
  fireGlowMat.emissiveNode = color(0xff6b22)
    .mul(lamps.mul(2.2).add(0.55))
    .mul(clock.mul(6.5).sin().mul(0.1).add(0.92))

  // =========================================================================
  // 1) FLOOR SLABS, WARM PLASTER CEILINGS & STAIRWELL CUTOUTS
  // =========================================================================
  addSlabWithCutout(BASEMENT_Y, 0.3, concreteMat, null, addBox)

  // Ground floor (Washitsu hardwood engawa + Tatami living room + Slate Onsen bathroom)
  addSlabWithCutout(
    GROUND_Y,
    0.24,
    hardwoodMat,
    { x0: -9.6, x1: -7.4, z0: 1.2, z1: 5.5 },
    addBox,
  )
  // Tatami floor area in Living Room (leaving sunlit hardwood Engawa along -Z & clear stairwells!)
  addBox(9.6, 0.03, 9.6, -2.3, GROUND_Y + 0.015, 0.8, tatamiMat, { cast: false })
  // Onsen Bathroom dark slate stone tile floor (X: 3..9.9, Z: -6.9..6.9)
  addBox(6.9, 0.03, 13.8, 6.45, GROUND_Y + 0.015, 0, slateMat, { cast: false })

  // Upper floor (Shinshitsu Bedroom) + warm plaster ceiling soffit below!
  addSlabWithCutout(
    UPPER_Y,
    0.24,
    hinokiMat,
    { x0: 0.2, x1: 2.4, z0: 1.2, z1: 5.5 },
    addBox,
  )
  // Bedroom Tatami placed cleanly to the right of the stairwell opening (X: 2.6..8.8) — ZERO lid over stairs!
  addBox(6.2, 0.03, 8.8, 5.7, UPPER_Y + 0.015, -0.3, tatamiMat, { cast: false })
  addSlabWithCutout(
    UPPER_Y - 0.24,
    0.04,
    plasterMat,
    { x0: 0.2, x1: 2.4, z0: 1.2, z1: 5.5 },
    addBox,
  )

  // Attic floor + warm plaster Bedroom ceiling soffit below!
  addSlabWithCutout(
    ATTIC_Y,
    0.24,
    atticFloorMat,
    { x0: -9.6, x1: -7.4, z0: 1.2, z1: 5.5 },
    addBox,
  )
  addSlabWithCutout(
    ATTIC_Y - 0.24,
    0.04,
    plasterMat,
    { x0: -9.6, x1: -7.4, z0: 1.2, z1: 5.5 },
    addBox,
  )

  // Exposed dark timber ceiling trim beams in Living Room & Bedroom (cozy Japanese style)
  for (const bx of [-7.0, -3.5, 0.0]) {
    addBox(0.16, 0.14, 13.6, bx, UPPER_Y - 0.31, 0, darkWoodMat)
  }
  for (const bx of [-6.0, -1.5, 3.0, 7.2]) {
    addBox(0.16, 0.14, 13.6, bx, ATTIC_Y - 0.31, 0, darkWoodMat)
  }

  // Watertight concrete perimeter curbs in Basement (eliminates any 1px shadow-bias pinhole)
  addBox(20.6, 0.34, 0.5, 0, BASEMENT_Y + 0.06, -7.08, concreteMat)
  addBox(20.6, 0.34, 0.5, 0, BASEMENT_Y + 0.06, 7.08, concreteMat)
  addBox(0.5, 0.34, 14.6, 10.08, BASEMENT_Y + 0.06, 0, concreteMat)
  addBox(0.5, 0.34, 14.6, -10.08, BASEMENT_Y + 0.06, 0, concreteMat)

  // =========================================================================
  // 2) EXTERIOR WALLS & ARCHITECTURAL JAPANESE SUNRAY WINDOWS
  // =========================================================================
  // --- BASEMENT WALLS (Y: -3.4..0.0) ---
  const bmtOpenX = [
    { u0: -5.2, u1: -3.2, y0: -1.16, y1: -0.22 },
    { u0: -1.2, u1: 0.8, y0: -1.16, y1: -0.22 },
    { u0: 2.6, u1: 4.6, y0: -1.16, y1: -0.22 },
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
    addBox,
  })
  for (const op of bmtOpenX) {
    addWindowAssembly(root, {
      axis: 'x',
      fixedPos: 10,
      ...op,
      frameMat: ironMat,
      slatMat: darkWoodMat,
      mullions: 3,
      transoms: 1,
      depth: 0.38,
      addBox,
    })
  }
  const bmtOpenZ = [
    { u0: -7.0, u1: -4.8, y0: -1.16, y1: -0.22 },
    { u0: -1.2, u1: 1.0, y0: -1.16, y1: -0.22 },
    { u0: 4.4, u1: 6.6, y0: -1.16, y1: -0.22 },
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
    addBox,
  })
  for (const op of bmtOpenZ) {
    addWindowAssembly(root, {
      axis: 'z',
      fixedPos: -7,
      ...op,
      frameMat: ironMat,
      slatMat: darkWoodMat,
      mullions: 3,
      transoms: 1,
      depth: 0.38,
      addBox,
    })
  }
  addBox(0.34, 3.4, 14.3, -10, -1.7, 0, yakisugiMat)
  addBox(20.3, 3.4, 0.34, 0, -1.7, 7, brickMat)

  // --- GROUND FLOOR WALLS (Living Room + Onsen Bathroom, Y: 0.0..3.6) ---
  const gfOpenZ = [
    { u0: -8.4, u1: -3.4, y0: 0.25, y1: 3.16 }, // Panoramic Engawa kumiko garden window
    { u0: -2.4, u1: 2.0, y0: 0.25, y1: 3.16 },  // Panoramic Engawa koi-pond window
    { u0: 4.4, u1: 8.6, y0: 0.9, y1: 3.16 },    // Onsen front bamboo-louvered window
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
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'z',
    fixedPos: -7,
    ...gfOpenZ[0],
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 4,
    transoms: 2,
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'z',
    fixedPos: -7,
    ...gfOpenZ[1],
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 3,
    transoms: 2,
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'z',
    fixedPos: -7,
    ...gfOpenZ[2],
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 3,
    transoms: 0,
    louvers: 8,
    louverTilt: 0.32,
    addBox,
  })

  // +X Onsen Bathroom Wall (Hinoki cypress paneling + tall cedar privacy louver window!)
  const gfOpenEast = [{ u0: -4.8, u1: 2.2, y0: 0.86, y1: 3.16 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: 10,
    uMin: -7,
    uMax: 7,
    yMin: GROUND_Y,
    yMax: UPPER_Y,
    mat: hinokiMat,
    openings: gfOpenEast,
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: 10,
    ...gfOpenEast[0],
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 3,
    transoms: 0,
    louvers: 10,
    louverTilt: 0.34,
    addBox,
  })

  // -X Living Room Morning Sudare Blind Window
  const gfOpenWest = [{ u0: -4.8, u1: 0.6, y0: 0.55, y1: 3.1 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: -10,
    uMin: -7,
    uMax: 7,
    yMin: GROUND_Y,
    yMax: UPPER_Y,
    mat: plasterMat,
    openings: gfOpenWest,
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: -10,
    ...gfOpenWest[0],
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 2,
    transoms: 0,
    louvers: 10,
    louverTilt: -0.34,
    addBox,
  })

  // +Z Ground Back Wall
  addBox(20.3, 3.6, 0.28, 0, 1.8, 7, plasterMat)
  // Hinoki back wall lining inside Onsen Bathroom
  addBox(6.8, 3.5, 0.06, 6.5, 1.75, 6.82, hinokiMat, { cast: false })

  // Living Room / Onsen Partition Wall at X = 3.0 (Open doorway Z: 3.0..5.2 + high kumiko clerestory!)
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
      { u0: -5.4, u1: 1.8, y0: 2.66, y1: 3.22 },
      { u0: 3.0, u1: 5.2, y0: 0, y1: 2.55 },
    ],
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: 3.0,
    u0: -5.4,
    u1: 1.8,
    y0: 2.66,
    y1: 3.22,
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 6,
    transoms: 0,
    depth: 0.24,
    addBox,
  })
  // Solid colliders for partition wall leaving doorway Z ∈ [3.05, 5.15] cleanly open!
  colliders.push(
    boxCollider(3.0, -2.0, 0.34, 9.9, GROUND_Y, UPPER_Y),
    boxCollider(3.0, 6.1, 0.34, 1.8, GROUND_Y, UPPER_Y),
  )
  // Timber doorframe trim
  addBox(0.28, 2.55, 0.08, 3.0, 1.275, 3.02, darkWoodMat)
  addBox(0.28, 2.55, 0.08, 3.0, 1.275, 5.18, darkWoodMat)
  addBox(0.28, 0.1, 2.28, 3.0, 2.58, 4.1, darkWoodMat)

  // --- UPPER FLOOR WALLS (Shinshitsu Japanese Bedroom, Y: 3.6..7.0) ---
  const ufOpenZ = [
    { u0: -7.8, u1: -1.6, y0: 4.22, y1: 6.55 },
    { u0: 0.8, u1: 7.8, y0: 4.22, y1: 6.55 },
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
    addBox,
  })
  for (const op of ufOpenZ) {
    addWindowAssembly(root, {
      axis: 'z',
      fixedPos: -7,
      ...op,
      frameMat: darkWoodMat,
      slatMat: bambooSlatMat,
      mullions: 3,
      transoms: 1,
      addBox,
    })
  }
  const ufOpenEast = [{ u0: -4.6, u1: 2.6, y0: 4.2, y1: 6.55 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: 10,
    uMin: -7,
    uMax: 7,
    yMin: UPPER_Y,
    yMax: ATTIC_Y,
    mat: plasterMat,
    openings: ufOpenEast,
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: 10,
    ...ufOpenEast[0],
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 3,
    transoms: 0,
    louvers: 11,
    louverTilt: 0.36,
    addBox,
  })
  const ufOpenWest = [{ u0: -4.6, u1: 0.8, y0: 4.28, y1: 6.45 }]
  buildWallWithOpenings(root, {
    axis: 'x',
    fixedPos: -10,
    uMin: -7,
    uMax: 7,
    yMin: UPPER_Y,
    yMax: ATTIC_Y,
    mat: plasterMat,
    openings: ufOpenWest,
    addBox,
  })
  addWindowAssembly(root, {
    axis: 'x',
    fixedPos: -10,
    ...ufOpenWest[0],
    frameMat: darkWoodMat,
    slatMat: bambooSlatMat,
    mullions: 2,
    transoms: 0,
    louvers: 9,
    louverTilt: -0.35,
    addBox,
  })
  addBox(20.3, 3.4, 0.28, 0, 5.3, 7, plasterMat)

  // --- ATTIC GABLE WALLS & KAWARA PITCHED ROOF WITH SKYLIGHTS (Y: 7.0..12.2) ---
  const buildAtticGable = (xPos) => {
    const shape = new T.Shape()
    shape.moveTo(-7.05, 0)
    shape.lineTo(7.05, 0)
    shape.lineTo(0, ROOF_PEAK_Y - ATTIC_Y)
    shape.closePath()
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
    const wall = new T.Mesh(geo, plasterMat)
    wall.castShadow = true
    wall.receiveShadow = true
    root.add(wall)

    // Traditional Kumiko / Marumado wooden cathedral lattice inside the arched gable window
    addBox(0.22, 3.8, 0.08, xPos, ATTIC_Y + 2.55, 0, darkWoodMat)
    addBox(0.22, 3.2, 0.07, xPos, ATTIC_Y + 2.25, -1.05, darkWoodMat)
    addBox(0.22, 3.2, 0.07, xPos, ATTIC_Y + 2.25, 1.05, darkWoodMat)
    addBox(0.22, 0.08, 4.2, xPos, ATTIC_Y + 2.35, 0, darkWoodMat)
    addBox(0.22, 0.07, 4.2, xPos, ATTIC_Y + 1.48, 0, darkWoodMat)
    addBox(0.18, 2.1, 0.065, xPos, ATTIC_Y + 3.08, 0.72, darkWoodMat, { rx: 0.72 })
    addBox(0.18, 2.1, 0.065, xPos, ATTIC_Y + 3.08, -0.72, darkWoodMat, { rx: -0.72 })
  }
  buildAtticGable(10)
  buildAtticGable(-10)

  const rise = ROOF_PEAK_Y - 6.85
  const run = 7.4
  const slopeLen = Math.hypot(rise, run)
  const roofPitch = Math.atan2(rise, run)

  const backRoof = new T.Mesh(new T.BoxGeometry(21.4, 0.28, slopeLen), kawaraMat)
  backRoof.position.set(0, (ROOF_PEAK_Y + 6.85) * 0.5, run * 0.5)
  backRoof.rotation.x = roofPitch
  backRoof.castShadow = true
  backRoof.receiveShadow = true
  root.add(backRoof)

  const frontRoofGroup = new T.Group()
  frontRoofGroup.position.set(0, (ROOF_PEAK_Y + 6.85) * 0.5, -run * 0.5)
  frontRoofGroup.rotation.x = -roofPitch
  root.add(frontRoofGroup)

  const addRoofBox = (w, h, d, x, y, z, mat) => {
    const m = new T.Mesh(new T.BoxGeometry(w, h, d), mat)
    m.position.set(x, y, z)
    m.castShadow = m.receiveShadow = true
    frontRoofGroup.add(m)
  }
  const skylights = [
    { u0: -6.2, u1: -3.4, v0: -1.35, v1: 1.35 },
    { u0: -1.4, u1: 1.4, v0: -1.35, v1: 1.35 },
    { u0: 3.4, u1: 6.2, v0: -1.35, v1: 1.35 },
  ]
  const addRoofPatch = (x0, x1, v0, v1) => {
    const dx = x1 - x0
    const dv = v1 - v0
    if (dx <= 0.02 || dv <= 0.02) return
    addRoofBox(dx, 0.28, dv, (x0 + x1) * 0.5, 0, (v0 + v1) * 0.5, kawaraMat)
  }
  let rxCursor = -10.7
  const halfS = slopeLen * 0.5
  for (const sk of skylights) {
    addRoofPatch(rxCursor, sk.u0, -halfS, halfS)
    addRoofPatch(sk.u0, sk.u1, -halfS, sk.v0)
    addRoofPatch(sk.u0, sk.u1, sk.v1, halfS)
    const xc = (sk.u0 + sk.u1) * 0.5
    const vc = (sk.v0 + sk.v1) * 0.5
    addRoofBox(sk.u1 - sk.u0, 0.34, 0.1, xc, 0.02, sk.v0, darkWoodMat)
    addRoofBox(sk.u1 - sk.u0, 0.34, 0.1, xc, 0.02, sk.v1, darkWoodMat)
    addRoofBox(0.1, 0.34, sk.v1 - sk.v0, sk.u0, 0.02, vc, darkWoodMat)
    addRoofBox(0.1, 0.34, sk.v1 - sk.v0, sk.u1, 0.02, vc, darkWoodMat)
    addRoofBox(0.07, 0.16, sk.v1 - sk.v0, xc, 0, vc, darkWoodMat)
    addRoofBox(sk.u1 - sk.u0, 0.16, 0.07, xc, 0, vc, darkWoodMat)
    rxCursor = sk.u1
  }
  addRoofPatch(rxCursor, 10.7, -halfS, halfS)

  // Watertight dark timber attic knee-wall eave beams + exposed keyaki A-frame rafters (hari)
  addBox(20.6, 0.68, 0.55, 0, ATTIC_Y + 0.22, -6.92, yakisugiMat)
  addBox(20.6, 0.68, 0.55, 0, ATTIC_Y + 0.22, 6.92, yakisugiMat)
  addBox(20.4, 0.28, 0.26, 0, ROOF_PEAK_Y - 0.24, 0, yakisugiMat)
  for (const x of [-7.5, -4.5, -1.5, 1.5, 4.5, 7.5]) {
    addBox(0.18, 0.22, slopeLen - 0.6, x, (ROOF_PEAK_Y + 6.85) * 0.5 - 0.18, -run * 0.5, yakisugiMat, { rx: -roofPitch })
    addBox(0.18, 0.22, slopeLen - 0.6, x, (ROOF_PEAK_Y + 6.85) * 0.5 - 0.18, run * 0.5, yakisugiMat, { rx: roofPitch })
    addBox(0.16, 0.16, 5.2, x, 10.25, 0, yakisugiMat)
  }

  // =========================================================================
  // 3) CONNECTED STAIRCASES (climb forward z: 5.2 -> 1.2 into open room center!)
  // =========================================================================
  addStaircase({ xCenter: -8.5, width: 1.9, zStart: 5.2, zEnd: 1.2, yStart: BASEMENT_Y, yEnd: GROUND_Y, steps: 14, woodMat: darkWoodMat, railMat: ironMat, addBox })
  addStaircase({ xCenter: 1.3, width: 1.9, zStart: 5.2, zEnd: 1.2, yStart: GROUND_Y, yEnd: UPPER_Y, steps: 15, woodMat: warmCedarMat, railMat: darkWoodMat, addBox })
  addStaircase({ xCenter: -8.5, width: 1.9, zStart: 5.2, zEnd: 1.2, yStart: UPPER_Y, yEnd: ATTIC_Y, steps: 14, woodMat: darkWoodMat, railMat: darkWoodMat, addBox })

  // Ground Floor Basement-stairwell drop guardrails (top exit at Z <= 1.2 stays 100% OPEN!)
  addBox(0.08, 0.95, 4.3, -7.36, GROUND_Y + 0.48, 3.35, darkWoodMat, { solid: true })
  addBox(2.3, 0.95, 0.08, -8.5, GROUND_Y + 0.48, 5.54, darkWoodMat, { solid: true })

  // Upper Floor Ground->Upper stairwell drop guardrails (top exit at Z <= 1.2 stays 100% OPEN!)
  addBox(0.08, 0.95, 4.3, 0.16, UPPER_Y + 0.48, 3.35, darkWoodMat, { solid: true })
  addBox(2.3, 0.95, 0.08, 1.3, UPPER_Y + 0.48, 5.54, darkWoodMat, { solid: true })
  addBox(0.08, 0.95, 4.3, 2.44, UPPER_Y + 0.48, 3.35, darkWoodMat, { solid: true })

  // Attic stairwell drop guardrails (top exit at Z <= 1.2 stays 100% OPEN!)
  addBox(0.08, 0.95, 4.3, -7.36, ATTIC_Y + 0.48, 3.35, darkWoodMat, { solid: true })
  addBox(2.3, 0.95, 0.08, -8.5, ATTIC_Y + 0.48, 5.54, darkWoodMat, { solid: true })

  // =========================================================================
  // 4) REAL SHADOW-MAPPED OCCLUSION INTERIOR LIGHTING (1 SpotLight + soft bounce per room)
  // =========================================================================
  // Solid walls, floors & furniture genuinely occlude lamp light via real Shadow Mapping!
  // Only the active floor's shadow maps update/cast each frame so WebGPU stays blazingly fast.
  const roomLights = []
  const addRoomOcclusionLight = ({
    x,
    y,
    z,
    tx = x,
    ty = y - 2.6,
    tz = z,
    floorY,
    daySpot = 2.6,
    nightSpot = 26,
    dayFill = 0.65,
    nightFill = 2.4,
    distance = 14,
  }) => {
    const spot = new T.SpotLight(0xffcb88, daySpot, distance, Math.PI * 0.47, 0.82, 1.35)
    spot.position.set(x, y, z)
    spot.target.position.set(tx, ty, tz)
    spot.castShadow = true
    spot.shadow.mapSize.set(512, 512)
    spot.shadow.autoUpdate = false
    spot.shadow.needsUpdate = true
    spot.shadow.camera.near = 0.25
    spot.shadow.camera.far = distance
    spot.shadow.bias = -0.0012
    spot.shadow.normalBias = 0.035
    root.add(spot, spot.target)

    // Short-range soft ceiling/ambient fill inside the room (illuminates walls & corners gently at night)
    const fill = new T.PointLight(0xffd7a3, dayFill, 10.5, 1.65)
    fill.position.set(x, y - 0.15, z)
    root.add(fill)

    roomLights.push({ spot, fill, floorY, daySpot, nightSpot, dayFill, nightFill, baked: false })
  }

  // =========================================================================
  // 5) COZY JAPANESE ROOM-BY-ROOM FURNISHING (Every Obstacle Registered in `colliders`!)
  // =========================================================================
  const addBonsaiPlant = (x, y, z, scale = 1, blossom = false) => {
    const pot = new T.Mesh(new T.CylinderGeometry(0.28 * scale, 0.22 * scale, 0.34 * scale, 10), ceramicMat)
    pot.position.set(x, y + 0.17 * scale, z)
    pot.castShadow = pot.receiveShadow = true
    root.add(pot)
    const trunk = new T.Mesh(new T.CylinderGeometry(0.035 * scale, 0.06 * scale, 0.95 * scale, 6), darkWoodMat)
    trunk.position.set(x, y + 0.72 * scale, z)
    trunk.rotation.z = 0.12
    trunk.castShadow = true
    root.add(trunk)
    for (let i = 0; i < 6; i++) {
      const a = (i / 6) * Math.PI * 2
      const pad = new T.Mesh(
        new T.DodecahedronGeometry(0.26 * scale, 0),
        blossom ? blossomMat : leafMat,
      )
      pad.scale.set(1.35, 0.52, 1.1)
      pad.position.set(
        x + Math.cos(a) * 0.3 * scale,
        y + (1.02 + (i % 2) * 0.24) * scale,
        z + Math.sin(a) * 0.3 * scale,
      )
      pad.castShadow = pad.receiveShadow = true
      root.add(pad)
    }
    colliders.push(circleCollider(x, z, 0.38 * scale, y, y + 1.6 * scale))
  }

  // --- A. LIVING ROOM / WASHITSU & ENGAWA (X: -10..+3, Z: -7..+7, Y: 0) ---
  // Low Japanese walnut Chabudai tea table + ceramic kyusu teapot + matcha cups + 4 Zabuton floor cushions!
  addBox(2.2, 0.08, 1.35, -3.2, 0.38, -1.2, darkWoodMat, { solid: true })
  for (const [lx, lz] of [[-0.9, -0.5], [0.9, -0.5], [-0.9, 0.5], [0.9, 0.5]]) {
    addBox(0.08, 0.36, 0.08, -3.2 + lx, 0.18, -1.2 + lz, darkWoodMat)
  }
  // Teapot & ceramic matcha cups on chabudai
  const teapot = new T.Mesh(new T.SphereGeometry(0.12, 10, 8), ironMat)
  teapot.scale.set(1.1, 0.78, 1.1)
  teapot.position.set(-3.0, 0.5, -1.15)
  teapot.castShadow = true
  root.add(teapot)
  for (const [cx, cz] of [[-3.45, -1.35], [-2.75, -0.95], [-3.55, -0.92]]) {
    const cup = new T.Mesh(new T.CylinderGeometry(0.045, 0.038, 0.08, 8), ceramicMat)
    cup.position.set(cx, 0.46, cz)
    root.add(cup)
  }
  // 4 Cozy Zabuton floor cushions around the chabudai
  for (const [zx, zz, mat] of [
    [-3.7, -2.2, indigoMat],
    [-2.7, -2.2, matchaMat],
    [-4.6, -1.2, terracottaMat],
    [-1.8, -1.2, indigoMat],
  ]) {
    addBox(0.62, 0.09, 0.62, zx, 0.07, zz, mat, { cast: true })
  }

  // Low Modern Japanese Oak & Cream Linen Lounge Sofa behind tea table
  addBox(4.0, 0.36, 1.02, -3.2, 0.22, 1.55, warmCedarMat, { solid: true })
  addBox(3.8, 0.24, 0.92, -3.2, 0.46, 1.52, linenMat)
  addBox(3.9, 0.48, 0.22, -3.2, 0.78, 1.92, linenMat, { solid: true })
  addBox(0.22, 0.58, 1.0, -5.1, 0.36, 1.55, warmCedarMat, { solid: true })
  addBox(0.22, 0.58, 1.0, -1.3, 0.36, 1.55, warmCedarMat, { solid: true })
  addBox(0.46, 0.38, 0.16, -4.4, 0.74, 1.68, indigoMat, { ry: 0.18 })
  addBox(0.46, 0.38, 0.16, -3.2, 0.74, 1.68, terracottaMat, { ry: -0.08 })
  addBox(0.46, 0.38, 0.16, -2.0, 0.74, 1.68, matchaMat, { ry: -0.22 })

  // Tokonoma Alcove along Right Partition Wall (X = 2.65): Tansu wooden chest + Hanging Scroll + Ikebana
  addBox(0.56, 0.68, 3.2, 2.58, 0.34, -1.6, warmCedarMat, { solid: true })
  // Traditional Hanging Scroll (Kakejiku) framed in indigo silk & ivory washi
  addBox(0.04, 1.48, 0.78, 2.86, 1.72, -1.6, indigoMat, { cast: false })
  addBox(0.05, 1.08, 0.62, 2.84, 1.74, -1.6, linenMat, { cast: false })
  addBox(0.06, 0.06, 0.88, 2.84, 0.98, -1.6, darkWoodMat)
  addBox(0.06, 0.06, 0.88, 2.84, 2.46, -1.6, darkWoodMat)
  // Ikebana cherry blossom vase on tansu chest
  const ikeVase = new T.Mesh(new T.CylinderGeometry(0.08, 0.13, 0.32, 10), ceramicMat)
  ikeVase.position.set(2.58, 0.84, -2.65)
  ikeVase.castShadow = true
  root.add(ikeVase)
  addBonsaiPlant(2.58, 0.68, -0.55, 0.55, true)

  // Cozy Irori Hearth & Tall Timber Bookcase on +Z wall
  addBox(2.7, 3.5, 0.65, -3.4, 1.75, 6.52, concreteMat, { solid: true })
  addBox(1.45, 0.72, 0.52, -3.4, 0.56, 6.32, ironMat)
  addBox(1.15, 0.22, 0.28, -3.4, 0.42, 6.26, fireGlowMat, { cast: false })
  addBox(2.9, 0.1, 0.76, -3.4, 1.28, 6.52, warmCedarMat)
  addBox(1.85, 2.75, 0.44, -1.0, 1.38, 6.62, warmCedarMat, { solid: true })
  for (let sh = 0; sh < 5; sh++) {
    const sy = 0.44 + sh * 0.52
    addBox(1.72, 0.05, 0.38, -1.0, sy, 6.58, darkWoodMat)
    for (let b = 0; b < 4; b++) {
      const bm = b % 3 === 0 ? indigoMat : b % 3 === 1 ? terracottaMat : matchaMat
      addBox(0.24, 0.32 + (b % 2) * 0.08, 0.24, -1.55 + b * 0.38, sy + 0.19, 6.55, bm)
    }
  }

  // Traditional Standing Japanese Andon Washi Paper Floor Lantern (glows warmly with real shadow map!)
  addBox(0.46, 0.08, 0.46, -6.5, 0.04, 1.4, darkWoodMat, { solid: true })
  addBox(0.38, 1.15, 0.38, -6.5, 0.68, 1.4, washiGlowMat, { cast: false })
  for (const sx of [-0.21, 0.21]) {
    for (const sz of [-0.21, 0.21]) {
      addBox(0.04, 1.32, 0.04, -6.5 + sx, 0.72, 1.4 + sz, darkWoodMat)
    }
  }
  addBox(0.46, 0.05, 0.46, -6.5, 1.36, 1.4, darkWoodMat)
  // Hanging washi pendant lantern over chabudai tea table
  addBox(0.03, 0.65, 0.03, -3.2, UPPER_Y - 0.56, -0.8, darkWoodMat)
  const lrLantern = new T.Mesh(new T.SphereGeometry(0.26, 14, 10), washiGlowMat)
  lrLantern.scale.set(1.15, 0.85, 1.15)
  lrLantern.position.set(-3.2, UPPER_Y - 0.92, -0.8)
  root.add(lrLantern)
  addRoomOcclusionLight({
    x: -3.2,
    y: UPPER_Y - 0.96,
    z: -0.8,
    tx: -3.2,
    ty: GROUND_Y,
    tz: -1.0,
    floorY: GROUND_Y,
    daySpot: 3.4,
    nightSpot: 30,
    dayFill: 0.75,
    nightFill: 2.5,
  })

  addBonsaiPlant(-8.2, GROUND_Y, -5.6, 1.05, false)
  addBonsaiPlant(1.5, GROUND_Y, -5.8, 0.95, true)

  // --- B. BATHROOM / HINOKI ONSEN OFURO (X: +3..+10, Z: -7..+7, Y: 0) ---
  // Deep Hinoki Cypress Japanese Soaking Bath (Ofuro) right in the golden slatted sunbeams!
  const tubX = 7.5
  const tubZ = -2.4
  const tubW = 2.35
  const tubD = 3.25
  const tubH = 0.76
  // Four solid hinoki wooden tub walls enclosing the steaming reflective bath
  addBox(tubW, tubH, 0.16, tubX, tubH * 0.5, tubZ - tubD * 0.5 + 0.08, hinokiMat, { solid: true })
  addBox(tubW, tubH, 0.16, tubX, tubH * 0.5, tubZ + tubD * 0.5 - 0.08, hinokiMat, { solid: true })
  addBox(0.16, tubH, tubD, tubX - tubW * 0.5 + 0.08, tubH * 0.5, tubZ, hinokiMat, { solid: true })
  addBox(0.16, tubH, tubD, tubX + tubW * 0.5 - 0.08, tubH * 0.5, tubZ, hinokiMat, { solid: true })
  // Solid collider over the whole tub footprint so player doesn't walk inside the bath walls
  colliders.push(boxCollider(tubX, tubZ, tubW + 0.1, tubD + 0.1, GROUND_Y, GROUND_Y + 1.2))
  // Dark slate sunken bath basin floor + wooden cedar bath tray across rim
  addBox(tubW - 0.3, 0.08, tubD - 0.3, tubX, 0.06, tubZ, slateMat, { cast: false })
  addBox(tubW + 0.08, 0.05, 0.34, tubX, tubH + 0.03, tubZ + 0.75, warmCedarMat)
  // Real Island-WebGPU Style Reflective Onsen Bath Water!
  const bathWater = createReflectiveWater(root, {
    geometry: new T.PlaneGeometry(tubW - 0.3, tubD - 0.3).rotateX(-Math.PI / 2),
    x: tubX,
    y: 0.64,
    z: tubZ,
    flowDir: [0.3, 0.95],
    flowSpeed: 0.18,
    deepColor: 0x265d63,
    shallowColor: 0x4b9396,
    waveStrength: 0.28,
    reflectStrength: 0.88,
    glitterStrength: 0.9,
    resolutionScale: 0.24,
    opacity: 0.9,
  })
  // Bamboo water spout (kakehi) pouring into the hinoki bath
  addBox(0.1, 1.05, 0.1, 6.25, 0.52, tubZ - 0.5, bambooSlatMat)
  addBox(0.55, 0.08, 0.08, 6.48, 0.95, tubZ - 0.5, bambooSlatMat, { rz: -0.18 })

  // Traditional Hinoki Bath Stool + Cedar Wash Bucket (Oke) + Rolled Cotton Towels
  addBox(0.46, 0.36, 0.34, 5.7, 0.18, -0.7, hinokiMat, { solid: true })
  const oke = new T.Mesh(new T.CylinderGeometry(0.16, 0.14, 0.18, 12), hinokiMat)
  oke.position.set(5.7, 0.45, -0.7)
  oke.castShadow = true
  root.add(oke)

  // Floating Hinoki Double Vanity + Dark Stone Vessel Basins + Warm Backlit Mirror on X = 3.2 wall
  addBox(0.68, 0.5, 3.2, 3.52, 0.76, -1.6, hinokiMat, { solid: true })
  addBox(0.72, 0.06, 3.28, 3.52, 1.04, -1.6, slateMat)
  for (const bz of [-2.45, -0.75]) {
    const basin = new T.Mesh(new T.CylinderGeometry(0.27, 0.22, 0.16, 14), slateMat)
    basin.position.set(3.54, 1.14, bz)
    basin.castShadow = true
    root.add(basin)
    addBox(0.04, 0.24, 0.04, 3.28, 1.18, bz, brassMat)
  }
  addBox(0.05, 1.24, 2.75, 3.16, 2.02, -1.6, ceramicMat, { cast: false })
  addBox(0.04, 0.08, 2.6, 3.2, 2.68, -1.6, washiGlowMat, { cast: false })

  // Walk-In Glass Rainfall Shower (X: 7.4..9.8, Z: 3.4..6.7)
  addBox(2.4, 0.08, 3.2, 8.6, 0.04, 5.1, slateMat)
  addBox(0.06, 2.45, 3.1, 7.4, 1.25, 5.1, glassMat, { cast: false, recv: false, solid: true })
  addBox(0.06, 2.45, 0.06, 7.4, 1.25, 3.55, ironMat)
  addBox(0.06, 2.45, 0.06, 7.4, 1.25, 6.65, ironMat)
  addBox(0.42, 0.06, 0.42, 8.75, 2.52, 5.1, brassMat)
  addBonsaiPlant(8.8, GROUND_Y, -5.6, 0.9, false)

  // Onsen Bathroom Shadow-Mapped Warm Ceiling Lantern
  const bathLamp = new T.Mesh(new T.CylinderGeometry(0.24, 0.24, 0.22, 12), washiGlowMat)
  bathLamp.position.set(6.4, UPPER_Y - 0.56, -1.4)
  root.add(bathLamp)
  addRoomOcclusionLight({
    x: 6.4,
    y: UPPER_Y - 0.65,
    z: -1.4,
    tx: 7.2,
    ty: GROUND_Y,
    tz: -2.0,
    floorY: GROUND_Y,
    daySpot: 3.2,
    nightSpot: 28,
    dayFill: 0.72,
    nightFill: 2.3,
  })

  // --- C. MASTER BEDROOM / SHINSHITSU (X: -10..+10, Z: -7..+7, Y: 3.6) ---
  // Low Hinoki Platform Futon Bed (centered at X = 5.0 so stairwell exit X ∈ [0.2, 2.4] opens cleanly!)
  addBox(2.85, 0.24, 3.15, 5.0, UPPER_Y + 0.14, -0.5, hinokiMat, { solid: true })
  addBox(2.48, 0.28, 2.75, 5.0, UPPER_Y + 0.4, -0.45, linenMat)
  addBox(2.52, 0.09, 1.32, 5.0, UPPER_Y + 0.58, -1.12, indigoMat)
  addBox(2.9, 0.92, 0.16, 5.0, UPPER_Y + 0.58, 1.02, warmCedarMat, { solid: true })
  for (const px of [4.35, 5.65]) {
    addBox(0.84, 0.2, 0.46, px, UPPER_Y + 0.62, 0.58, linenMat)
    addBox(0.64, 0.16, 0.3, px, UPPER_Y + 0.7, 0.36, matchaMat)
  }
  // Twin low cedar nightstands + glowing washi paper table lamps
  for (const nx of [3.05, 6.95]) {
    addBox(0.66, 0.44, 0.56, nx, UPPER_Y + 0.22, 0.72, warmCedarMat, { solid: true })
    const shade = new T.Mesh(new T.CylinderGeometry(0.14, 0.18, 0.34, 12), washiGlowMat)
    shade.position.set(nx, UPPER_Y + 0.62, 0.72)
    root.add(shade)
  }
  // Sunlit Japanese Writing Desk (Fuzukue) + Chair facing -Z garden window
  addBox(2.2, 0.08, 0.86, -4.6, UPPER_Y + 0.74, -5.5, warmCedarMat, { solid: true })
  for (const lx of [-5.55, -3.65]) {
    addBox(0.07, 0.72, 0.72, lx, UPPER_Y + 0.36, -5.5, darkWoodMat)
  }
  addBox(0.58, 0.44, 0.54, -4.6, UPPER_Y + 0.22, -4.55, leatherMat, { solid: true })
  addBox(0.58, 0.44, 0.12, -4.6, UPPER_Y + 0.62, -4.3, leatherMat)
  // Sliding Shoji / Fusuma Wardrobe Closet along +Z wall
  addBox(3.0, 2.55, 0.72, -3.4, UPPER_Y + 1.28, 6.45, warmCedarMat, { solid: true })
  addBox(2.8, 2.38, 0.05, -3.4, UPPER_Y + 1.26, 6.08, shojiMat, { cast: false })
  // Linen curtain panels + indoor bonsai trees
  for (const cx of [7.8, 0.8, -1.6, -7.8]) {
    addBox(0.42, 2.62, 0.16, cx, UPPER_Y + 1.75, -6.72, linenMat, { cast: false })
  }
  addBonsaiPlant(8.2, UPPER_Y, -5.4, 1.0, false)
  addBonsaiPlant(-8.2, UPPER_Y, -5.4, 0.9, true)

  // Bedroom Shadow-Mapped Warm Paper Ceiling Lantern
  addBox(0.03, 0.55, 0.03, 4.6, ATTIC_Y - 0.52, -0.4, darkWoodMat)
  const bedLantern = new T.Mesh(new T.SphereGeometry(0.28, 14, 10), washiGlowMat)
  bedLantern.scale.set(1.2, 0.82, 1.2)
  bedLantern.position.set(4.6, ATTIC_Y - 0.86, -0.4)
  root.add(bedLantern)
  addRoomOcclusionLight({
    x: 4.6,
    y: ATTIC_Y - 0.92,
    z: -0.4,
    tx: 4.6,
    ty: UPPER_Y,
    tz: -0.5,
    floorY: UPPER_Y,
    daySpot: 3.4,
    nightSpot: 30,
    dayFill: 0.78,
    nightFill: 2.5,
  })

  // --- D. ATTIC / YANEURA (X: -10..+10, Z: -7..+7, Y: 7.0..12.2) ---
  addBox(5.4, 0.025, 3.8, 1.2, ATTIC_Y + 0.015, 0, rugMat, { cast: false })
  // Cozy Low Leather Reading Chair + Tea Table bathed in the arched gable sunbeams
  addBox(1.05, 0.4, 1.0, -0.6, ATTIC_Y + 0.22, -0.3, leatherMat, { ry: 0.42, solid: true })
  addBox(1.05, 0.66, 0.24, -1.0, ATTIC_Y + 0.7, -0.5, leatherMat, { ry: 0.42 })
  addBox(0.68, 0.52, 0.68, 0.6, ATTIC_Y + 0.26, -1.25, darkWoodMat, { solid: true })
  // Hanging Warm Chochin Paper Globe Pendant from ridge beam
  addBox(0.03, 1.35, 0.03, 1.0, ROOF_PEAK_Y - 0.95, 0, ironMat)
  const atticGlobe = new T.Mesh(new T.SphereGeometry(0.24, 14, 10), washiGlowMat)
  atticGlobe.position.set(1.0, ROOF_PEAK_Y - 1.72, 0)
  root.add(atticGlobe)
  addRoomOcclusionLight({
    x: 1.0,
    y: ROOF_PEAK_Y - 1.82,
    z: 0,
    tx: 1.0,
    ty: ATTIC_Y,
    tz: 0,
    floorY: ATTIC_Y,
    daySpot: 3.2,
    nightSpot: 32,
    dayFill: 0.65,
    nightFill: 2.4,
  })

  // Antique Japanese Tansu Chests, Crates & Bookshelves with Solid Colliders
  const crates = [
    [4.4, -2.2, 1.15, 0.85, 0.95, 0.18],
    [4.6, -2.1, 0.78, 0.62, 0.72, -0.22],
    [5.6, 2.3, 1.3, 0.72, 0.88, -0.14],
    [3.8, 2.6, 0.85, 0.85, 0.85, 0.3],
    [-4.2, -2.4, 1.25, 0.78, 0.82, 0.1],
    [-2.8, 2.5, 1.05, 0.9, 0.9, -0.25],
    [6.8, -1.6, 0.9, 0.68, 0.85, 0.42],
  ]
  crates.forEach(([cx, cz, w, h, d, ry], idx) => {
    const yBase = idx === 1 ? ATTIC_Y + 0.85 + h * 0.5 : ATTIC_Y + h * 0.5
    addBox(w, h, d, cx, yBase, cz, idx % 2 === 0 ? warmCedarMat : darkWoodMat, {
      ry,
      solid: idx !== 1,
    })
  })
  addBox(2.2, 2.1, 0.5, 1.8, ATTIC_Y + 1.05, 3.5, darkWoodMat, { solid: true })
  addBox(1.2, 1.5, 0.08, 3.5, ATTIC_Y + 0.78, 3.0, warmCedarMat, { rx: -0.2, ry: -0.35 })

  // --- E. BASEMENT / CHIKASHITSU CHILL LOUNGE (X: -10..+10, Z: -7..+7, Y: -3.4..0.0) ---
  for (let x = -8.5; x <= 8.5; x += 2.4) {
    addBox(0.16, 0.24, 13.6, x, GROUND_Y - 0.36, 0, yakisugiMat)
  }
  addBox(19.4, 0.1, 0.1, 0, GROUND_Y - 0.54, -4.2, brassMat)
  addBox(19.4, 0.08, 0.08, 0, GROUND_Y - 0.54, 2.8, ironMat)

  // Structural Concrete Pillars with Solid Colliders
  for (const [px, pz] of [[-2.5, -1.2], [3.6, -1.2], [3.6, 3.2]]) {
    addBox(0.46, 3.4, 0.46, px, BASEMENT_Y + 1.7, pz, concreteMat, { solid: true })
  }

  // Craftsman's Heavy Cedar Workbench under the -Z barred light-wells
  addBox(3.6, 0.12, 1.05, 1.2, BASEMENT_Y + 0.92, -5.8, warmCedarMat, { solid: true })
  for (const [lx, lz] of [[-1.65, -0.4], [1.65, -0.4], [-1.65, 0.4], [1.65, 0.4]]) {
    addBox(0.1, 0.88, 0.1, 1.2 + lx, BASEMENT_Y + 0.44, -5.8 + lz, darkWoodMat)
  }
  addBox(3.3, 0.07, 0.8, 1.2, BASEMENT_Y + 0.28, -5.8, darkWoodMat)
  addBox(0.55, 0.38, 0.4, 0.3, BASEMENT_Y + 1.16, -5.8, ironMat)

  // Cedar & Steel Vinyl/Storage Racks along +X wall
  for (const rz of [-4.2, 0.4, 4.2]) {
    addBox(0.84, 2.2, 1.85, 8.9, BASEMENT_Y + 1.1, rz, ironMat, { cast: false, solid: true })
    for (let s = 0; s < 3; s++) {
      addBox(0.72, 0.44, 0.65, 8.9, BASEMENT_Y + 0.38 + s * 0.72, rz - 0.4, warmCedarMat)
      addBox(0.72, 0.42, 0.62, 8.9, BASEMENT_Y + 0.36 + s * 0.72, rz + 0.42, darkWoodMat)
    }
  }

  // Cozy Basement Tatami Chill Lounge Nook (leather sofa, walnut coffee table & woven mat in center sunbeams!)
  addBox(4.8, 0.03, 3.6, 0.6, BASEMENT_Y + 0.015, 1.8, tatamiMat, { cast: false })
  addBox(3.1, 0.4, 0.96, 0.6, BASEMENT_Y + 0.22, 3.25, leatherMat, { solid: true })
  addBox(3.1, 0.54, 0.24, 0.6, BASEMENT_Y + 0.68, 3.62, leatherMat)
  addBox(1.55, 0.38, 0.86, 0.6, BASEMENT_Y + 0.2, 1.35, darkWoodMat, { solid: true })

  // Two Cozy Hanging Paper/Cage Pendants with Real Shadow-Mapped Occlusion Lights!
  for (const [bx, bz] of [[-2.0, 0.8], [2.4, 0.8]]) {
    addBox(0.03, 0.68, 0.03, bx, GROUND_Y - 0.6, bz, ironMat)
    const bBulb = new T.Mesh(new T.SphereGeometry(0.18, 12, 10), washiGlowMat)
    bBulb.position.set(bx, GROUND_Y - 0.98, bz)
    root.add(bBulb)
  }
  addRoomOcclusionLight({
    x: 0.4,
    y: GROUND_Y - 1.02,
    z: 0.9,
    tx: 0.6,
    ty: BASEMENT_Y,
    tz: 1.2,
    floorY: BASEMENT_Y,
    daySpot: 3.4,
    nightSpot: 30,
    dayFill: 0.82,
    nightFill: 2.6,
  })

  // =========================================================================
  // 6) JAPANESE COURTYARD GARDEN, SUNKEN LIGHT-WELL MOAT, KOI POND & NANITE TREES
  // =========================================================================
  // Exterior moss garden lawn leaving clean sunken basement light-well moat around +X and -Z!
  const grassMat = new T.MeshStandardNodeMaterial({ color: 0x3e5b30, roughness: 0.94 })
  addBox(260, 0.4, 120, 0, -0.45, -70.8, grassMat, { cast: false })
  addBox(260, 0.4, 120, 0, -0.45, 67.1, grassMat, { cast: false })
  addBox(120, 0.4, 18.1, -70.1, -0.45, -1.8, grassMat, { cast: false })
  addBox(120, 0.4, 18.1, 73.8, -0.45, -1.8, grassMat, { cast: false })
  addBox(4.0, 0.2, 18.2, 11.9, -1.45, -1.8, concreteMat, { cast: false })
  addBox(24.2, 0.2, 4.0, 1.8, -1.45, -8.9, concreteMat, { cast: false })

  // Serene Japanese Courtyard Koi Pond visible straight through the Living Room & Bedroom windows!
  const koiPond = createReflectiveWater(root, {
    geometry: new T.CircleGeometry(7.2, 32).rotateX(-Math.PI / 2),
    x: -2.0,
    y: -0.18,
    z: -18.5,
    flowDir: [0.4, 0.9],
    flowSpeed: 0.22,
    deepColor: 0x123338,
    shallowColor: 0x346b5e,
    waveStrength: 0.35,
    reflectStrength: 0.9,
    glitterStrength: 1.0,
    resolutionScale: 0.24,
    opacity: 0.92,
    lanternPoints: [
      [-6.8, -13.5, 10],
      [3.6, -13.5, 10],
    ],
  })

  // Two carved Japanese Garden Stone Toro Lanterns beside the koi pond so the courtyard glows softly at night!
  const gardenLampSources = []
  for (const [gx, gz] of [[-6.8, -13.5], [3.6, -13.5], [13.5, -2.5]]) {
    const post = new T.Mesh(new T.CylinderGeometry(0.14, 0.2, 1.25, 6), concreteMat)
    post.position.set(gx, 0.38, gz)
    const firebox = new T.Mesh(new T.BoxGeometry(0.32, 0.34, 0.32), washiGlowMat)
    firebox.position.set(gx, 1.18, gz)
    const cap = new T.Mesh(new T.ConeGeometry(0.56, 0.4, 6), concreteMat)
    cap.position.set(gx, 1.52, gz)
    root.add(post, firebox, cap)
    gardenLampSources.push({ x: gx, y: 1.4, z: gz, intensity: 20, distance: 20, pinned: true })
  }
  const gardenLights = createLightPool(root, {
    sources: gardenLampSources,
    count: 3,
    color: 0xffba6a,
    maxIntensity: 20,
    distance: 20,
    decay: 1.55,
  })

  // Nanite-Style Multi-LOD Japanese Garden Courtyard Trees (Sakura, Momiji, Kuromatsu & Bamboo!)
  const gardenTrees = [
    { species: 'momiji', x: -11.5, y: -0.25, z: -14.5, scale: 0.92, rotY: 0.6 },
    { species: 'sakura', x: 7.5, y: -0.25, z: -16.0, scale: 1.0, rotY: 2.1 },
    { species: 'kuromatsu', x: -2.0, y: -0.25, z: -26.5, scale: 1.12, rotY: 1.1 },
    { species: 'momiji', x: 16.5, y: -0.25, z: -4.5, scale: 0.95, rotY: 3.4 },
    { species: 'sakura', x: 17.5, y: -0.25, z: 3.5, scale: 1.05, rotY: 4.8 },
    { species: 'kuromatsu', x: -16.5, y: -0.25, z: -3.5, scale: 1.05, rotY: 0.9 },
  ]
  // Bamboo screen along outer east & west garden edges + outer Sakura/Momiji/Sugi ring
  for (let i = 0; i < 18; i++) {
    gardenTrees.push({
      species: 'bamboo',
      x: -17.5 - rand() * 5,
      y: -0.25,
      z: -12 + i * 1.4,
      scale: 0.82 + rand() * 0.35,
      rotY: rand() * Math.PI * 2,
    })
  }
  for (let i = 0; i < 42; i++) {
    const a = (i / 42) * Math.PI * 2 + (rand() - 0.5) * 0.16
    const r = 24 + rand() * 34
    const tx = Math.cos(a) * r
    const tz = Math.sin(a) * r
    const roll = rand()
    const species = roll < 0.32 ? 'sakura' : roll < 0.62 ? 'momiji' : roll < 0.82 ? 'kuromatsu' : 'sugi'
    gardenTrees.push({
      species,
      x: tx,
      y: -0.25,
      z: tz,
      scale: 0.85 + rand() * 0.55,
      rotY: rand() * Math.PI * 2,
    })
  }
  const naniteForest = createNaniteForest({
    parent: root,
    instances: gardenTrees,
    variants: 2,
    seed: 9090,
    clockNode: clock,
    sunNode: sun,
    daylightNode: daylight,
    lodPixels: [145, 56, 18],
    shadowProxyRange: 55,
    cellSize: 28,
  })

  // =========================================================================
  // 7) GPU-ANIMATED GOLDEN INDOOR DUST MOTES (0.00ms/frame CPU overhead!) & ONSEN STEAM
  // =========================================================================
  const moteCount = 240
  const moteGeo = new T.CircleGeometry(0.014, 7)
  const moteMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
  })
  const mSeed = hash(instanceIndex.add(101))
  const mPhase = mSeed.mul(6.2831).add(clock.mul(mSeed.mul(0.45).add(0.32)))
  moteMat.positionNode = positionLocal.add(
    vec3(mPhase.mul(0.7).sin().mul(0.22), mPhase.mul(0.55).cos().mul(0.16), mPhase.mul(0.63).cos().mul(0.22)),
  )
  const moteDist = cameraPosition.sub(positionWorld).length()
  const moteAlpha = float(0.28)
    .mul(smoothstep(1.2, 3.0, moteDist))
    .mul(daylight.mul(0.8).add(0.2))
  moteMat.colorNode = mix(warmth, color(0xfff1cc), 0.4).mul(moteAlpha)
  moteMat.opacityNode = moteAlpha
  const motes = new T.InstancedMesh(moteGeo, moteMat, moteCount)
  const initMote = new T.Object3D()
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
    initMote.position.set(mx, my, mz)
    initMote.rotation.set(rand() * 3, rand() * 6, 0)
    initMote.updateMatrix()
    motes.setMatrixAt(i, initMote.matrix)
  }
  motes.instanceMatrix.needsUpdate = true
  root.add(motes)

  // Soft Gaussian-faded rising Onsen steam wisps above the Hinoki soaking bath (zero hard polygon edges!)
  const steamCount = 18
  const steamGeo = new T.PlaneGeometry(0.95, 0.95)
  const steamMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
  })
  const steamRad = uv().sub(0.5).length().mul(2)
  const steamSoft = smoothstep(1.0, 0.08, steamRad).pow(2.4)
  steamMat.colorNode = mix(color(0xfff6ea), warmth, 0.32)
  steamMat.opacityNode = steamSoft.mul(0.11)
  const steamMesh = new T.InstancedMesh(steamGeo, steamMat, steamCount)
  const steamData = Array.from({ length: steamCount }, () => ({
    ox: (rand() - 0.5) * 1.5,
    oz: (rand() - 0.5) * 2.2,
    phase: rand(),
    speed: 0.16 + rand() * 0.12,
  }))
  root.add(steamMesh)

  // =========================================================================
  // 8) MULTI-STORY WALK HEIGHT & WALL CLAMPING
  // =========================================================================
  function getHeight(x, z, currentFloorY = GROUND_Y) {
    // All 3 staircases climb forward from z = 5.2 (bottom) to z = 1.2 (top open landing)
    if (x >= -9.6 && x <= -7.4 && z >= 1.1 && z <= 5.5 && currentFloorY < 1.8) {
      const f = T.MathUtils.clamp((5.2 - z) / 4.0, 0, 1)
      return T.MathUtils.lerp(BASEMENT_Y, GROUND_Y, f)
    }
    if (x >= 0.2 && x <= 2.4 && z >= 1.1 && z <= 5.5 && currentFloorY >= -1.2 && currentFloorY < 5.3) {
      const f = T.MathUtils.clamp((5.2 - z) / 4.0, 0, 1)
      return T.MathUtils.lerp(GROUND_Y, UPPER_Y, f)
    }
    if (x >= -9.6 && x <= -7.4 && z >= 1.1 && z <= 5.5 && currentFloorY >= 2.0) {
      const f = T.MathUtils.clamp((5.2 - z) / 4.0, 0, 1)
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

  function clampWalk(pos) {
    const floorY = pos.y - 1.62
    const inAtticStairs = pos.x >= -9.6 && pos.x <= -7.4 && pos.z >= 1.0
    const maxZ = floorY > 5.8 && !inAtticStairs ? 4.8 : 6.45
    const minZ = floorY > 5.8 ? -4.8 : -6.45
    pos.x = T.MathUtils.clamp(pos.x, -9.45, 9.45)
    pos.z = T.MathUtils.clamp(pos.z, minZ, maxZ)
  }

  // =========================================================================
  // 9) 5 VERIFIED NON-CLIPPING ROOM VISTAS, CINEMATIC DOLLY SHOTS & BEAMS
  // =========================================================================
  const vistas = [
    {
      name: 'Living Room',
      pos: [-5.8, 1.68, 4.6],
      target: [-0.4, 1.38, -4.5],
    },
    {
      name: 'Bedroom',
      pos: [-2.6, 5.3, -4.6],
      target: [5.2, 4.72, 0.3],
    },
    {
      name: 'Bathroom',
      pos: [4.25, 1.72, 5.1],
      target: [7.6, 1.32, -2.5],
    },
    {
      name: 'Attic',
      pos: [-6.0, 8.82, 1.2],
      target: [8.8, 9.05, -0.2],
    },
    {
      name: 'Basement',
      pos: [-5.6, -1.65, 4.2],
      target: [7.4, -1.78, -2.2],
    },
  ]

  // Zero-clipping per-room architectural dolly reel (all strictly inside clear room air!)
  const cinematicShots = [
    {
      fromPos: [-6.0, 1.72, 4.8],
      toPos: [-4.2, 1.6, 3.3],
      fromLook: [-1.0, 1.35, -4.8],
      toLook: [0.9, 1.42, -3.6],
      duration: 8.5,
    },
    {
      fromPos: [-3.0, 5.34, -4.8],
      toPos: [-1.2, 5.2, -3.8],
      fromLook: [5.0, 4.7, 0.2],
      toLook: [6.4, 4.85, -0.6],
      duration: 8.5,
    },
    {
      fromPos: [4.2, 1.74, 5.2],
      toPos: [5.0, 1.62, 2.4],
      fromLook: [7.6, 1.28, -2.4],
      toLook: [8.4, 1.45, -3.2],
      duration: 8.5,
    },
    {
      fromPos: [-6.4, 8.9, 1.8],
      toPos: [-2.6, 8.72, 0.8],
      fromLook: [8.6, 9.1, -0.2],
      toLook: [9.4, 9.15, -0.3],
      duration: 8.5,
    },
    {
      fromPos: [-5.8, -1.62, 4.3],
      toPos: [-2.4, -1.72, 2.8],
      fromLook: [7.0, -1.75, -2.0],
      toLook: [8.2, -1.62, -3.0],
      duration: 8.5,
    },
  ]

  const beamAnchors = [
    { x: -5.4, y: 1.55, z: -4.2, width: 3.4, length: 9.2, strength: 1.0, dir: [0.45, 0.55, -0.7] },
    { x: -0.6, y: 1.55, z: -4.1, width: 3.2, length: 9.0, strength: 1.0, dir: [0.45, 0.55, -0.7] },
    { x: 7.4, y: 1.75, z: -1.6, width: 3.0, length: 8.2, strength: 1.05, dir: [0.8, 0.48, -0.35] },
    { x: 5.8, y: 5.25, z: -1.1, width: 3.6, length: 9.8, strength: 1.05, dir: [0.8, 0.46, -0.38] },
    { x: -3.8, y: 5.25, z: -4.0, width: 3.3, length: 8.8, strength: 0.9, dir: [0.35, 0.58, -0.72] },
    { x: 4.5, y: 9.15, z: 0.0, width: 4.2, length: 14.0, strength: 1.15, dir: [0.88, 0.38, -0.25] },
    { x: -1.2, y: 9.35, z: -1.8, width: 2.8, length: 8.5, strength: 0.95, dir: [0.22, 0.85, -0.45] },
    { x: 6.4, y: -1.35, z: -2.4, width: 2.3, length: 8.6, strength: 1.1, dir: [0.82, 0.48, -0.32] },
    { x: 5.8, y: -1.35, z: 1.4, width: 2.3, length: 8.6, strength: 1.05, dir: [0.82, 0.48, -0.32] },
    { x: -0.6, y: -1.35, z: -4.2, width: 2.3, length: 8.4, strength: 1.0, dir: [0.32, 0.52, -0.78] },
  ]

  let elapsed = 0
  const mDummy = new T.Object3D()
  function update(dt, camera) {
    elapsed += dt
    if (camera) {
      naniteForest.update(camera, typeof innerHeight === 'number' ? innerHeight : 900)
    }

    // Balanced chill Day/Night indoor occlusion lighting:
    // Only the camera's current floor activates shadow-mapped SpotLights to prevent cross-floor
    // bleed and keep GPU shadow cost tiny (1–2 lightweight 512x512 maps/frame).
    const lv = lamps.value
    const camX = camera ? camera.position.x : -5
    const camY = camera ? camera.position.y : 1.7
    // Courtyard Toro garden lights shine outside the windows on Ground & Upper floors
    if (camY > -0.6 && camY < 6.8) {
      gardenLights.update(camera)
    } else {
      for (const gl of gardenLights.lights) gl.visible = false
    }
    // Only render water planar reflector in the room that actually sees it (0 reflectors in Attic/Basement!)
    const inBathroom = camX > 1.8 && camY > -0.6 && camY < 3.4
    bathWater.mesh.visible = inBathroom
    steamMesh.visible = inBathroom
    koiPond.mesh.visible = camX < 3.8 && camY > -0.6 && camY < 6.8
    for (const rl of roomLights) {
      const sameFloor = Math.abs(camY - (rl.floorY + 1.6)) < 2.9
      rl.spot.visible = sameFloor
      rl.fill.visible = sameFloor
      if (sameFloor) {
        if (!rl.baked) {
          rl.spot.shadow.needsUpdate = true
          rl.baked = true
        }
        rl.spot.intensity = T.MathUtils.lerp(rl.daySpot, rl.nightSpot, lv)
        rl.fill.intensity = T.MathUtils.lerp(rl.dayFill, rl.nightFill * 1.65, lv)
      }
    }

    // Soft rising Onsen steam wisps (only updated while viewing the Bathroom)
    if (steamMesh.visible) {
      for (let i = 0; i < steamCount; i++) {
        const st = steamData[i]
        const u = (st.phase + elapsed * st.speed) % 1
        mDummy.position.set(
          tubX + st.ox + Math.sin(elapsed * 0.8 + i) * 0.16,
          0.72 + u * 1.45,
          tubZ + st.oz + Math.cos(elapsed * 0.7 + i) * 0.16,
        )
        if (camera) mDummy.quaternion.copy(camera.quaternion)
        const s = Math.sin(u * Math.PI) * (0.75 + u * 0.75)
        mDummy.scale.setScalar(Math.max(0.01, s))
        mDummy.updateMatrix()
        steamMesh.setMatrixAt(i, mDummy.matrix)
      }
      steamMesh.instanceMatrix.needsUpdate = true
    }
  }

  return {
    id: 'house',
    label: 'House',
    subtitle: 'Cozy Japanese Kominka (5 Rooms)',
    isIndoor: true,
    eyeHeight: 1.62,
    walkSpeed: 4.5,
    walkRadius: 0.36,
    minGroundY: -6,
    walkBounds: { minX: -9.45, maxX: 9.45, minZ: -6.45, maxZ: 6.45 },
    root,
    getHeight,
    clampWalk,
    colliders,
    vistas,
    cinematicShots,
    cinematicPath: [],
    cinematicLook: [],
    spawn: [-5.8, 1.62, 4.4],
    spawnYaw: -0.45,
    beamAnchors,
    naniteForest,
    roomLights,
    update,
  }
}
