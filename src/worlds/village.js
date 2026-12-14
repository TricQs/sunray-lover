import * as T from 'three/webgpu'
import {
  positionWorld as p,
  normalWorld,
  float,
  color,
  mix,
  smoothstep,
  texture,
  mx_noise_float,
} from 'three/tsl'
import {
  clock,
  sun,
  daylight,
  lamps,
  random,
  fbm2D,
} from '../config.js'
import { getTextures } from '../textures.js'
import { createNaniteForest } from '../nanite.js'
import { createReflectiveWater } from '../water.js'
import { createLightPool } from '../nightlights.js'
import {
  createSkyLanterns,
  createAnimeFireworks,
  buildFestivalProps,
} from '../festival.js'
import { boxCollider, circleCollider } from '../collision.js'

const WORLD_SIZE = 380
const WATER_Y = 0.85

// Grand Anime Mountain Prayer Shrine & Towering Staircase geometry constants
export const SHRINE_X = 0
export const STAIR_Z_START = -24
export const STAIR_Z_END = -78
export const STAIR_W = 5.8
export const SHRINE_Y = 31.4
const PAGODA_X = 32
const PAGODA_Z = -50

// Main flagstone shrine path (ishidatami): meanders through southern festival village,
// crosses the arched Taiko-bashi bridge, then aligns cleanly onto the Grand Shrine Staircase!
function pathCenterX(z) {
  const base = Math.sin(z * 0.03) * 10
  if (z >= -12) return base
  const pull = T.MathUtils.smoothstep(-z, 12, 24)
  return T.MathUtils.lerp(base, SHRINE_X, pull)
}

// Serene mountain river flowing east-west across the village valley
function riverCenterZ(x) {
  return -4 + Math.sin(x * 0.038) * 8.5
}

const BRIDGE_X = pathCenterX(-4)
const BRIDGE_Z = riverCenterZ(BRIDGE_X)
const BRIDGE_SPAN = 16.5
const BRIDGE_W = 4.6
const BRIDGE_Z_NORTH = BRIDGE_Z - BRIDGE_SPAN * 0.5
const BRIDGE_Z_SOUTH = BRIDGE_Z + BRIDGE_SPAN * 0.5

// Arched wooden Taiko-bashi drum bridge deck elevation (returns null off-bridge)
function getBridgeDeckY(x, z) {
  if (Math.abs(x - BRIDGE_X) > BRIDGE_W * 0.5 + 0.15) return null
  const dz = z - BRIDGE_Z
  if (Math.abs(dz) > BRIDGE_SPAN * 0.5 + 0.35) return null
  const t = T.MathUtils.clamp(dz / BRIDGE_SPAN, -0.5, 0.5)
  return WATER_Y + 0.15 + Math.cos(t * Math.PI) * 2.15 + 1.05 + 0.16
}

// Continuous elevation profile for the towering 3-flight Grand Shrine Staircase (26m vertical climb!)
export function getShrineStairElevation(z) {
  if (z >= STAIR_Z_START) return 5.4
  if (z >= -42) return T.MathUtils.lerp(5.4, 14.0, (STAIR_Z_START - z) / 18)
  if (z >= -45) return 14.0 // First scenic Torii & Toro landing
  if (z >= -60) return T.MathUtils.lerp(14.0, 22.8, (-45 - z) / 15)
  if (z >= -63) return 22.8 // Second high scenic landing
  if (z >= STAIR_Z_END) return T.MathUtils.lerp(22.8, SHRINE_Y, (-63 - z) / 15)
  return SHRINE_Y
}

// Walkable surface height for the Grand Staircase, Summit Courtyard, and Haiden Prayer Steps
function getShrineSurfaceY(x, z) {
  const dx = Math.abs(x - SHRINE_X)
  // Towering Stone Staircase flights & landings
  if (dx <= STAIR_W * 0.5 + 0.12 && z <= STAIR_Z_START + 0.5 && z >= STAIR_Z_END) {
    return getShrineStairElevation(z)
  }
  // Summit Prayer Shrine Courtyard plateau
  if (dx <= 15.8 && z < STAIR_Z_END && z >= -104) {
    // Front wooden prayer steps climbing onto the Haiden veranda right up to the offering box!
    if (dx <= 3.6 && z <= -86.6 && z >= -90.2) {
      const t = T.MathUtils.clamp((-86.6 - z) / 2.2, 0, 1)
      return SHRINE_Y + t * 1.05
    }
    return SHRINE_Y
  }
  return null
}

// Raw ground/riverbed terrain height (keeps the river deep and completely open under the bridge)
export function getVillageTerrainHeight(x, z) {
  const riverDist = Math.abs(z - riverCenterZ(x))
  const riverCut = -2.8 * (1 - T.MathUtils.smoothstep(riverDist, 4.5, 14.5))

  const r = Math.hypot(x, z)
  const outerHills = T.MathUtils.smoothstep(r, 52, 152) * 36
  const gentleRoll =
    fbm2D(x + 13, z - 9, 46, 3, 211) * 10.5 +
    fbm2D(x, z, 15, 2, 241) * 2.1

  // Shrine mountain rises dramatically north of the river (-Z) up toward the Anime Prayer Shrine!
  const northShrineRise = T.MathUtils.smoothstep(-z, 14, 82) * 24.5
  const pathDist = Math.abs(x - pathCenterX(z))
  const pathFlat = 1 - T.MathUtils.smoothstep(pathDist, 2.8, 7.8)

  let h =
    2.75 +
    riverCut +
    northShrineRise +
    outerHills +
    gentleRoll * (0.42 + outerHills * 0.024)

  // Grade hillside smoothly beneath the Grand Staircase so stone steps & retaining walls hug the mountain
  if (z < -18 && z > -82) {
    const stairTarget = getShrineStairElevation(z) - 0.18
    const stairXMask = 1 - T.MathUtils.smoothstep(Math.abs(x - SHRINE_X), 4.2, 18.5)
    const stairZMask =
      T.MathUtils.smoothstep(-z, 18, 24) * (1 - T.MathUtils.smoothstep(-z, 76, 82))
    h = T.MathUtils.lerp(h, stairTarget, stairXMask * stairZMask * 0.94)
  }

  // Flat hilltop Shrine Summit Plateau at Y = 31.4m (x: -16..+16, z: -78..-104)
  const platDx = Math.max(0, Math.abs(x - SHRINE_X) - 14.5)
  const platDz = Math.max(0, Math.abs(z + 91) - 13.0)
  const shrinePlat = 1 - T.MathUtils.smoothstep(Math.hypot(platDx, platDz), 0, 15.5)
  h = T.MathUtils.lerp(h, SHRINE_Y - 0.12, shrinePlat * 0.98)

  // Flat eastern ridge plaza for the 3-tiered Pagoda at (PAGODA_X, PAGODA_Z)
  const pagodaPlaza =
    1 - T.MathUtils.smoothstep(Math.hypot(x - PAGODA_X, z - PAGODA_Z), 7, 16)
  h = T.MathUtils.lerp(h, 18.6, pagodaPlaza * 0.92)

  // Grade ONLY the north & south riverbank bridge abutments (riverDist 6.5..12.5) to meet bridge ends cleanly
  const abutBand =
    T.MathUtils.smoothstep(riverDist, 6.2, 8.0) *
    (1 - T.MathUtils.smoothstep(riverDist, 8.6, 12.8))
  const abutX = 1 - T.MathUtils.smoothstep(Math.abs(x - BRIDGE_X), 2.8, 6.8)
  const bankBlend = abutBand * abutX
  h = T.MathUtils.lerp(h, 2.16, bankBlend * 0.92)

  // Gentle approach path leveling away from the river channel & staircase
  const dryPath =
    pathFlat *
    T.MathUtils.smoothstep(riverDist, 7.2, 11.0) *
    (1 - T.MathUtils.smoothstep(-z, 18, 25))
  h = T.MathUtils.lerp(h, Math.max(h, 2.2), dryPath * 0.35)

  return Math.max(-1.8, h)
}

// Walkable surface height: rides smoothly over the arched bridge AND climbs the entire Grand Shrine Staircase!
export function getVillageHeight(x, z) {
  let h = getVillageTerrainHeight(x, z)
  const deck = getBridgeDeckY(x, z)
  if (deck !== null) h = Math.max(h, deck)
  const shrine = getShrineSurfaceY(x, z)
  if (shrine !== null) h = Math.max(h, shrine)
  return h
}

// Traditional curved-eave Japanese kawara gable roof (irimoya silhouette)
function buildJapaneseRoof(w, d, pitchH, roofMat, trimMat) {
  const g = new T.Group()
  const hw = w * 0.5 + 0.85
  const hd = d * 0.5 + 0.95
  for (const side of [-1, 1]) {
    const segs = 5
    const geo = new T.PlaneGeometry(w + 1.7, Math.hypot(hd, pitchH), 2, segs)
    const pa = geo.attributes.position
    for (let i = 0; i < pa.count; i++) {
      const ly = pa.getY(i)
      const t = ly / Math.hypot(hd, pitchH) + 0.5
      const curve = Math.sin(t * Math.PI) * -0.26
      const zOut = (1 - t) * hd * side
      const yUp = t * pitchH + curve
      pa.setY(i, yUp)
      pa.setZ(i, zOut)
    }
    geo.computeVertexNormals()
    const slope = new T.Mesh(geo, roofMat)
    slope.material.side = T.DoubleSide
    slope.castShadow = true
    slope.receiveShadow = true
    g.add(slope)
  }
  const tri = new T.Shape()
  tri.moveTo(-d * 0.5 - 0.1, 0)
  tri.lineTo(d * 0.5 + 0.1, 0)
  tri.lineTo(0, pitchH - 0.08)
  tri.closePath()
  const triGeo = new T.ExtrudeGeometry(tri, { depth: w, bevelEnabled: false })
  triGeo.rotateY(Math.PI / 2)
  triGeo.translate(-w * 0.5, 0, 0)
  const gableFill = new T.Mesh(triGeo, trimMat)
  gableFill.castShadow = true
  gableFill.receiveShadow = true
  g.add(gableFill)

  const ridge = new T.Mesh(new T.BoxGeometry(w + 2.0, 0.32, 0.36), roofMat)
  ridge.position.set(0, pitchH + 0.08, 0)
  ridge.castShadow = true
  g.add(ridge)
  for (const sx of [-1, 1]) {
    const finial = new T.Mesh(new T.BoxGeometry(0.28, 0.52, 0.44), roofMat)
    finial.position.set(sx * (hw + 0.05), pitchH + 0.24, 0)
    finial.rotation.z = sx * -0.22
    g.add(finial)
  }
  return g
}

// Iconic Japanese Vermilion Torii Gate
function buildTorii(vermilionMat, darkCapMat, stoneMat, scale = 1) {
  const g = new T.Group()
  const h = 5.4 * scale
  const span = 3.8 * scale
  for (const sx of [-1, 1]) {
    const base = new T.Mesh(
      new T.CylinderGeometry(0.28 * scale, 0.34 * scale, 0.72 * scale, 10),
      stoneMat,
    )
    base.position.set(sx * span * 0.5, 0.36 * scale, 0)
    base.castShadow = base.receiveShadow = true
    g.add(base)

    const pillar = new T.Mesh(
      new T.CylinderGeometry(0.19 * scale, 0.23 * scale, h, 10),
      vermilionMat,
    )
    pillar.position.set(sx * span * 0.5, h * 0.5, 0)
    pillar.rotation.z = sx * 0.035
    pillar.castShadow = pillar.receiveShadow = true
    g.add(pillar)
  }
  const nuki = new T.Mesh(
    new T.BoxGeometry(span * 1.38, 0.28 * scale, 0.22 * scale),
    vermilionMat,
  )
  nuki.position.set(0, h * 0.81, 0)
  nuki.castShadow = true
  g.add(nuki)

  const kasagi = new T.Mesh(
    new T.BoxGeometry(span * 1.56, 0.34 * scale, 0.46 * scale),
    vermilionMat,
  )
  kasagi.position.set(0, h * 0.99, 0)
  kasagi.castShadow = true
  g.add(kasagi)

  const cap = new T.Mesh(
    new T.BoxGeometry(span * 1.62, 0.16 * scale, 0.54 * scale),
    darkCapMat,
  )
  cap.position.set(0, h * 1.04, 0)
  cap.castShadow = true
  g.add(cap)

  for (const sx of [-1, 1]) {
    const tip = new T.Mesh(
      new T.BoxGeometry(0.65 * scale, 0.26 * scale, 0.52 * scale),
      darkCapMat,
    )
    tip.position.set(sx * span * 0.84, h * 1.07, 0)
    tip.rotation.z = sx * 0.26
    g.add(tip)
  }
  const tablet = new T.Mesh(
    new T.BoxGeometry(0.46 * scale, 0.72 * scale, 0.16 * scale),
    darkCapMat,
  )
  tablet.position.set(0, h * 0.9, 0)
  g.add(tablet)
  return g
}

// Carved Japanese Granite Stone Lantern (Toro) with glowing warm firebox
function buildStoneLantern(stoneMat, glowMat, scale = 1) {
  const g = new T.Group()
  const base = new T.Mesh(
    new T.CylinderGeometry(0.32 * scale, 0.42 * scale, 0.36 * scale, 6),
    stoneMat,
  )
  base.position.y = 0.18 * scale
  const post = new T.Mesh(
    new T.CylinderGeometry(0.14 * scale, 0.18 * scale, 1.15 * scale, 8),
    stoneMat,
  )
  post.position.y = 0.86 * scale
  const platform = new T.Mesh(
    new T.CylinderGeometry(0.38 * scale, 0.26 * scale, 0.22 * scale, 6),
    stoneMat,
  )
  platform.position.y = 1.5 * scale
  const firebox = new T.Mesh(
    new T.BoxGeometry(0.32 * scale, 0.36 * scale, 0.32 * scale),
    glowMat,
  )
  firebox.position.y = 1.78 * scale
  const cap = new T.Mesh(
    new T.ConeGeometry(0.58 * scale, 0.44 * scale, 6),
    stoneMat,
  )
  cap.position.y = 2.15 * scale
  const finial = new T.Mesh(new T.SphereGeometry(0.1 * scale, 8, 6), stoneMat)
  finial.position.y = 2.42 * scale
  for (const m of [base, post, platform, cap, finial]) {
    m.castShadow = m.receiveShadow = true
  }
  g.add(base, post, platform, firebox, cap, finial)
  return g
}

// Stylized Guardian Komainu Stone Statue on Carved Pedestal flanking the Shrine entrance
function buildKomainu(stoneMat) {
  const g = new T.Group()
  const ped = new T.Mesh(new T.BoxGeometry(1.15, 1.15, 1.35), stoneMat)
  ped.position.y = 0.58
  const body = new T.Mesh(new T.BoxGeometry(0.68, 0.72, 0.96), stoneMat)
  body.position.set(0, 1.48, -0.05)
  body.rotation.x = -0.18
  const chest = new T.Mesh(new T.DodecahedronGeometry(0.42, 0), stoneMat)
  chest.position.set(0, 1.88, 0.22)
  const head = new T.Mesh(new T.DodecahedronGeometry(0.32, 0), stoneMat)
  head.position.set(0, 2.24, 0.36)
  for (const m of [ped, body, chest, head]) {
    m.castShadow = m.receiveShadow = true
  }
  g.add(ped, body, chest, head)
  return g
}

/**
 * Iconic Anime Mountain Prayer Shrine (Takamine Jinja):
 * - Grand 100+ step stone staircase (Ishidan) climbing 26m up the mountainside with Senbon Torii
 * - Summit paved courtyard with scenic cliff overlooks, Komainu guardians, Temizuya water basin,
 *   Ema prayer plaque rack, and main Haiden Prayer Hall with Chigi/Katsuogi roof, Saisen-bako
 *   offering chest, braided Shimenawa + white Shide, and Suzu brass bell + red-white bell rope!
 */
function buildAnimeHighlandShrine(
  parent,
  {
    graniteMat,
    kawaraMat,
    plasterMat,
    darkTimberMat,
    vermilionMat,
    darkCapMat,
    goldMat,
    shojiMat,
    lanternGlowMat,
    chochinMat,
    colliders,
    toroSources,
  },
) {
  const shrineGroup = new T.Group()
  parent.add(shrineGroup)

  const hinokiMat = new T.MeshStandardNodeMaterial({ color: 0xc89b68, roughness: 0.72 })
  const ropeMat = new T.MeshStandardNodeMaterial({ color: 0xc9a86a, roughness: 0.88 })
  const whitePaperMat = new T.MeshStandardNodeMaterial({
    color: 0xf9f6ee,
    roughness: 0.65,
    side: T.DoubleSide,
  })
  const waterBasinMat = new T.MeshStandardNodeMaterial({
    color: 0x3b8ea5,
    roughness: 0.12,
    metalness: 0.2,
  })
  const shrineLanternMat = new T.MeshStandardNodeMaterial({ roughness: 0.45 })
  shrineLanternMat.colorNode = color(0xfff5dc)
  shrineLanternMat.emissiveNode = color(0xffc96e).mul(lamps.mul(3.1).add(0.32))

  // 1) Towering Grand Stone Staircase (3 dramatic flights + 2 scenic landings = 104 crisp risers!)
  const stepGeo = new T.BoxGeometry(STAIR_W, 0.42, 0.62)
  const stepPositions = []
  const flights = [
    [-24, -42, 34],
    [-45, -60, 32],
    [-63, -78, 32],
  ]
  for (const [z0, z1, count] of flights) {
    for (let i = 0; i < count; i++) {
      const z = T.MathUtils.lerp(z0, z1, (i + 0.5) / count)
      const y = getShrineStairElevation(z) - 0.19
      stepPositions.push([SHRINE_X, y, z])
    }
  }
  const stepsInst = new T.InstancedMesh(stepGeo, graniteMat, stepPositions.length)
  stepsInst.castShadow = stepsInst.receiveShadow = true
  const dummy = new T.Object3D()
  for (let i = 0; i < stepPositions.length; i++) {
    dummy.position.set(...stepPositions[i])
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    stepsInst.setMatrixAt(i, dummy.matrix)
  }
  stepsInst.instanceMatrix.needsUpdate = true
  shrineGroup.add(stepsInst)

  // Two stone landings between flights
  for (const [lz, ly] of [
    [-43.5, 14.0],
    [-61.5, 22.8],
  ]) {
    const landing = new T.Mesh(new T.BoxGeometry(STAIR_W + 1.4, 2.2, 3.4), graniteMat)
    landing.position.set(SHRINE_X, ly - 1.1, lz)
    landing.castShadow = landing.receiveShadow = true
    shrineGroup.add(landing)
  }

  // Sloped stone side cheek walls & vermilion handrails flanking the entire climb
  for (const [z0, z1] of [
    [-24, -42],
    [-45, -60],
    [-63, -78],
  ]) {
    const y0 = getShrineStairElevation(z0)
    const y1 = getShrineStairElevation(z1)
    const run = Math.abs(z1 - z0)
    const rise = y1 - y0
    const slopeLen = Math.hypot(run, rise) + 0.4
    const pitch = Math.atan2(rise, run)
    const zMid = (z0 + z1) * 0.5
    const yMid = (y0 + y1) * 0.5

    for (const sx of [-1, 1]) {
      const wx = SHRINE_X + sx * (STAIR_W * 0.5 + 0.38)
      const cheek = new T.Mesh(new T.BoxGeometry(0.76, 1.9, slopeLen), graniteMat)
      cheek.position.set(wx, yMid - 0.15, zMid)
      cheek.rotation.x = pitch
      cheek.castShadow = cheek.receiveShadow = true
      shrineGroup.add(cheek)

      const rail = new T.Mesh(new T.BoxGeometry(0.16, 0.14, slopeLen), vermilionMat)
      rail.position.set(wx, yMid + 1.12, zMid)
      rail.rotation.x = pitch
      rail.castShadow = true
      shrineGroup.add(rail)
    }
  }
  // Staircase side wall colliders keep Walk mode safely centered while keeping the full 5.8m stair lane open!
  for (const sx of [-1, 1]) {
    colliders.push(
      boxCollider(
        SHRINE_X + sx * (STAIR_W * 0.5 + 0.52),
        (STAIR_Z_START + STAIR_Z_END) * 0.5,
        0.72,
        Math.abs(STAIR_Z_END - STAIR_Z_START),
        4.0,
        SHRINE_Y + 4,
      ),
    )
  }

  // 2) Towering Summit Senbon Torii Tunnel marching up the high staircase + Grand Otorii at Summit!
  const stairToriiZs = [-18, -26, -31.5, -37, -48, -53.5, -59, -66, -72]
  for (const tz of stairToriiZs) {
    const tx = pathCenterX(tz)
    const ty = getVillageHeight(tx, tz)
    const scale = tz === -18 ? 1.24 : 1.02
    const torii = buildTorii(vermilionMat, darkCapMat, graniteMat, scale)
    torii.position.set(tx, ty - 0.12, tz)
    if (tz === -18) {
      const dx = pathCenterX(tz - 2) - pathCenterX(tz + 2)
      torii.rotation.y = Math.atan2(dx, -4)
    }
    shrineGroup.add(torii)
    const halfSpan = 1.9 * scale
    const cosY = Math.cos(torii.rotation.y)
    const sinY = Math.sin(torii.rotation.y)
    colliders.push(
      circleCollider(tx - halfSpan * cosY, tz + halfSpan * sinY, 0.42, ty - 1, ty + 6),
      circleCollider(tx + halfSpan * cosY, tz - halfSpan * sinY, 0.42, ty - 1, ty + 6),
    )
  }

  // Summit Grand Otorii crowning the top of the stairs!
  const summitTorii = buildTorii(vermilionMat, darkCapMat, graniteMat, 1.38)
  summitTorii.position.set(SHRINE_X, SHRINE_Y - 0.08, STAIR_Z_END - 0.8)
  shrineGroup.add(summitTorii)
  colliders.push(
    circleCollider(SHRINE_X - 2.62, STAIR_Z_END - 0.8, 0.52, SHRINE_Y - 1, SHRINE_Y + 8),
    circleCollider(SHRINE_X + 2.62, STAIR_Z_END - 0.8, 0.52, SHRINE_Y - 1, SHRINE_Y + 8),
  )

  // 3) Summit Granite Courtyard Terrace & Scenic Valley-Overlook Tamagaki Railing
  const courtSlab = new T.Mesh(new T.BoxGeometry(31, 3.6, 26), graniteMat)
  courtSlab.position.set(SHRINE_X, SHRINE_Y - 1.8, -91)
  courtSlab.receiveShadow = courtSlab.castShadow = true
  shrineGroup.add(courtSlab)

  // Flagstone center approach aisle leading from Otorii straight to the Prayer Hall steps
  const aisle = new T.Mesh(new T.BoxGeometry(4.8, 0.08, 11.5), darkCapMat)
  aisle.position.set(SHRINE_X, SHRINE_Y + 0.03, -83.2)
  aisle.receiveShadow = true
  shrineGroup.add(aisle)

  // Low vermilion Tamagaki wooden cliff railings flanking the overlook (leaving stair entrance completely open!)
  const addFenceSpan = (x, z, w, d) => {
    const railTop = new T.Mesh(new T.BoxGeometry(w, 0.14, d), vermilionMat)
    railTop.position.set(x, SHRINE_Y + 1.05, z)
    const railMid = new T.Mesh(new T.BoxGeometry(w, 0.1, d), vermilionMat)
    railMid.position.set(x, SHRINE_Y + 0.55, z)
    railTop.castShadow = railMid.castShadow = true
    shrineGroup.add(railTop, railMid)
    const posts = Math.max(2, Math.round(Math.max(w, d) / 2.6) + 1)
    for (let i = 0; i < posts; i++) {
      const f = i / (posts - 1) - 0.5
      const px = w >= d ? x + f * w : x
      const pz = d > w ? z + f * d : z
      const post = new T.Mesh(new T.BoxGeometry(0.18, 1.15, 0.18), vermilionMat)
      post.position.set(px, SHRINE_Y + 0.56, pz)
      post.castShadow = true
      shrineGroup.add(post)
    }
    colliders.push(boxCollider(x, z, Math.max(w, 0.45), Math.max(d, 0.45), SHRINE_Y - 1, SHRINE_Y + 2.2))
  }
  addFenceSpan(-9.4, -78.2, 11.8, 0.2) // South-west cliff overlook rail
  addFenceSpan(9.4, -78.2, 11.8, 0.2)  // South-east cliff overlook rail
  addFenceSpan(-15.3, -91.0, 0.2, 25.4) // West courtyard perimeter rail
  addFenceSpan(15.3, -91.0, 0.2, 25.4)  // East courtyard perimeter rail
  addFenceSpan(0, -103.6, 30.6, 0.2)    // North rear cliff rail

  // 4) Guardian Komainu Statues flanking the Summit Entrance
  for (const sx of [-1, 1]) {
    const kx = SHRINE_X + sx * 4.1
    const kz = -80.4
    const koma = buildKomainu(graniteMat)
    koma.position.set(kx, SHRINE_Y, kz)
    koma.rotation.y = sx < 0 ? 0.32 : -0.32
    shrineGroup.add(koma)
    colliders.push(boxCollider(kx, kz, 1.4, 1.5, SHRINE_Y - 1, SHRINE_Y + 3))
  }

  // 5) Temizuya / Chozuya Purification Water Pavilion (West side of Summit Courtyard)
  const temX = -9.6
  const temZ = -84.2
  const temizuya = new T.Group()
  temizuya.position.set(temX, SHRINE_Y, temZ)
  for (const px of [-1.7, 1.7]) {
    for (const pz of [-1.2, 1.2]) {
      const post = new T.Mesh(new T.CylinderGeometry(0.12, 0.14, 3.0, 8), darkTimberMat)
      post.position.set(px, 1.5, pz)
      post.castShadow = true
      temizuya.add(post)
    }
  }
  const temRoof = buildJapaneseRoof(4.2, 3.0, 1.35, kawaraMat, plasterMat)
  temRoof.position.y = 3.0
  temizuya.add(temRoof)
  // Carved granite water trough + shimmering sacred water + bamboo spout
  const trough = new T.Mesh(new T.BoxGeometry(2.1, 0.85, 1.15), graniteMat)
  trough.position.y = 0.42
  trough.castShadow = trough.receiveShadow = true
  const waterSurf = new T.Mesh(new T.PlaneGeometry(1.78, 0.84).rotateX(-Math.PI / 2), waterBasinMat)
  waterSurf.position.y = 0.86
  const bambooPipe = new T.Mesh(new T.CylinderGeometry(0.05, 0.05, 1.9, 6).rotateZ(Math.PI / 2), hinokiMat)
  bambooPipe.position.set(0, 1.12, -0.35)
  const ladle = new T.Mesh(new T.CylinderGeometry(0.06, 0.05, 0.09, 6), hinokiMat)
  ladle.position.set(0.38, 0.92, 0.15)
  temizuya.add(trough, waterSurf, bambooPipe, ladle)
  shrineGroup.add(temizuya)
  colliders.push(boxCollider(temX, temZ, 4.0, 3.0, SHRINE_Y - 1, SHRINE_Y + 4))

  // 6) Ema Prayer Plaque Display Rack (East side of Summit Courtyard)
  const emaX = 9.6
  const emaZ = -84.2
  const emaRack = new T.Group()
  emaRack.position.set(emaX, SHRINE_Y, emaZ)
  emaRack.rotation.y = -0.35
  for (const sx of [-1.8, 1.8]) {
    const post = new T.Mesh(new T.BoxGeometry(0.14, 2.55, 0.14), darkTimberMat)
    post.position.set(sx, 1.28, 0)
    post.castShadow = true
    emaRack.add(post)
  }
  const emaRoof = new T.Mesh(new T.BoxGeometry(4.3, 0.14, 0.95), kawaraMat)
  emaRoof.position.set(0, 2.58, 0)
  emaRoof.rotation.x = 0.12
  emaRoof.castShadow = true
  emaRack.add(emaRoof)
  // 3 rows × 10 miniature wooden Ema prayer wish plaques!
  const plaqueGeo = new T.BoxGeometry(0.24, 0.2, 0.03)
  const plaqueInst = new T.InstancedMesh(plaqueGeo, hinokiMat, 30)
  let pi = 0
  for (let row = 0; row < 3; row++) {
    const bar = new T.Mesh(new T.BoxGeometry(3.55, 0.06, 0.06), darkTimberMat)
    bar.position.set(0, 1.05 + row * 0.45, 0)
    emaRack.add(bar)
    for (let col = 0; col < 10; col++) {
      dummy.position.set(-1.5 + col * 0.33, 0.91 + row * 0.45, 0.04)
      dummy.rotation.set(0.08, (col % 3 - 1) * 0.08, ((col + row) % 5 - 2) * 0.05)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      plaqueInst.setMatrixAt(pi++, dummy.matrix)
    }
  }
  plaqueInst.instanceMatrix.needsUpdate = true
  emaRack.add(plaqueInst)
  shrineGroup.add(emaRack)
  colliders.push(boxCollider(emaX, emaZ, 4.0, 1.2, SHRINE_Y - 1, SHRINE_Y + 3))

  // 7) Iconic Anime Main Prayer Hall (Haiden / Honden) at Summit Center (z = -94.2, facing South!)
  const hallZ = -94.2
  const hall = new T.Group()
  hall.position.set(SHRINE_X, SHRINE_Y, hallZ)
  shrineGroup.add(hall)

  // Carved stone foundation plinth + wooden engawa veranda
  const plinth = new T.Mesh(new T.BoxGeometry(15.2, 1.05, 10.6), graniteMat)
  plinth.position.y = 0.525
  plinth.castShadow = plinth.receiveShadow = true
  hall.add(plinth)

  const veranda = new T.Mesh(new T.BoxGeometry(15.8, 0.18, 11.2), hinokiMat)
  veranda.position.y = 1.08
  veranda.castShadow = veranda.receiveShadow = true
  hall.add(veranda)

  // 5 Wide wooden front prayer steps climbing up to the offering altar!
  for (let s = 0; s < 5; s++) {
    const step = new T.Mesh(new T.BoxGeometry(6.4, 0.22, 0.48), hinokiMat)
    step.position.set(0, 0.11 + s * 0.21, 7.5 - s * 0.45)
    step.castShadow = step.receiveShadow = true
    hall.add(step)
  }

  // Sanctuary core walls (plaster + timber framing) + glowing golden inner shoji doors
  const coreBody = new T.Mesh(new T.BoxGeometry(12.2, 4.7, 7.6), plasterMat)
  coreBody.position.set(0, 3.48, -0.45)
  coreBody.castShadow = coreBody.receiveShadow = true
  hall.add(coreBody)

  const sanctumShoji = new T.Mesh(new T.PlaneGeometry(6.8, 3.4), shojiMat)
  sanctumShoji.position.set(0, 3.05, 3.38)
  hall.add(sanctumShoji)

  // Perimeter vermilion shrine pillars + gilded transom lintel
  for (const px of [-6.8, -4.4, -2.2, 2.2, 4.4, 6.8]) {
    const col = new T.Mesh(new T.CylinderGeometry(0.22, 0.25, 4.85, 10), vermilionMat)
    col.position.set(px, 3.55, 4.95)
    col.castShadow = true
    hall.add(col)
  }
  const frontBeam = new T.Mesh(new T.BoxGeometry(14.6, 0.34, 0.38), vermilionMat)
  frontBeam.position.set(0, 5.82, 4.95)
  frontBeam.castShadow = true
  hall.add(frontBeam)

  // Front canopy overhang roof (kohai) sheltering the prayer altar
  const kohai = new T.Mesh(new T.BoxGeometry(8.8, 0.24, 3.6), kawaraMat)
  kohai.position.set(0, 6.08, 6.1)
  kohai.rotation.x = 0.26
  kohai.castShadow = true
  hall.add(kohai)

  // Grand curved Irimoya main roof + iconic Shinto crossed golden Chigi horns & Katsuogi ridge logs!
  const mainRoof = buildJapaneseRoof(16.6, 11.4, 4.45, kawaraMat, plasterMat)
  mainRoof.position.set(0, 5.75, 0)
  hall.add(mainRoof)

  // Crossed golden Chigi finials at ±X roof gables (unmistakable Shinto anime shrine silhouette!)
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      const chigi = new T.Mesh(new T.BoxGeometry(0.24, 3.2, 0.32), goldMat)
      chigi.position.set(sx * 7.85, 10.65, sz * 0.42)
      chigi.rotation.x = sz * 0.52
      chigi.castShadow = true
      hall.add(chigi)
    }
  }
  // 5 Cylindrical gilded Katsuogi ridge logs across the crest
  for (let k = -2; k <= 2; k++) {
    const log = new T.Mesh(new T.CylinderGeometry(0.24, 0.24, 1.9, 10).rotateX(Math.PI / 2), goldMat)
    log.position.set(k * 2.45, 10.58, 0)
    log.castShadow = true
    hall.add(log)
  }

  // --- ANIME PRAYER ALTAR DETAILS (Saisen-bako + Shimenawa + Shide + Suzu Bell & Red-White Rope!) ---
  // Slatted wooden offering chest (Saisen-bako) right in front of the sanctuary steps
  const saisen = new T.Mesh(new T.BoxGeometry(2.8, 0.92, 1.15), darkTimberMat)
  saisen.position.set(0, 1.58, 4.85)
  saisen.castShadow = saisen.receiveShadow = true
  hall.add(saisen)
  for (let b = -3; b <= 3; b++) {
    const slat = new T.Mesh(new T.BoxGeometry(2.62, 0.06, 0.06), hinokiMat)
    slat.position.set(0, 2.06, 4.85 + b * 0.13)
    hall.add(slat)
  }

  // Braided sacred Shimenawa straw rope sweeping under the front beam + white zig-zag Shide streamers!
  const shimeSegs = 12
  for (let i = 0; i < shimeSegs; i++) {
    const t0 = i / shimeSegs - 0.5
    const t1 = (i + 1) / shimeSegs - 0.5
    const x0 = t0 * 4.4
    const x1 = t1 * 4.4
    const y0 = 5.42 - Math.cos(t0 * Math.PI) * 0.34
    const y1 = 5.42 - Math.cos(t1 * Math.PI) * 0.34
    const thick = 0.14 + Math.cos(((t0 + t1) * 0.5) * Math.PI) * 0.14
    const seg = new T.Mesh(
      new T.CylinderGeometry(thick, thick, Math.hypot(x1 - x0, y1 - y0) + 0.06, 8).rotateZ(Math.PI / 2),
      ropeMat,
    )
    seg.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, 5.18)
    seg.rotation.z = Math.atan2(y1 - y0, x1 - x0)
    hall.add(seg)
  }
  for (const sx of [-1.5, -0.75, 0, 0.75, 1.5]) {
    const shide = new T.Mesh(new T.PlaneGeometry(0.18, 0.62), whitePaperMat)
    shide.position.set(sx, 4.78 - Math.cos((sx / 2.2) * Math.PI * 0.5) * 0.25, 5.22)
    shide.rotation.z = sx * 0.06
    hall.add(shide)
  }

  // Brass Shrine Bell (Suzu) + iconic thick braided red-and-white Suzu-o prayer bell rope!
  const suzu = new T.Mesh(new T.SphereGeometry(0.34, 12, 10), goldMat)
  suzu.position.set(0, 4.45, 5.38)
  hall.add(suzu)
  for (let r = 0; r < 11; r++) {
    const knot = new T.Mesh(
      new T.CylinderGeometry(0.11, 0.12, 0.24, 8),
      r % 2 === 0 ? vermilionMat : whitePaperMat,
    )
    knot.position.set(0, 4.08 - r * 0.19, 5.38)
    hall.add(knot)
  }

  // Pair of warm glowing white-gold shrine lanterns (Takahari Chochin) flanking the altar
  for (const sx of [-2.45, 2.45]) {
    const lantern = new T.Mesh(new T.SphereGeometry(0.42, 12, 10), shrineLanternMat)
    lantern.scale.set(0.82, 1.38, 0.82)
    lantern.position.set(sx, 4.15, 5.25)
    hall.add(lantern)
  }

  // Main sanctuary solid collider (allows walking onto front wooden steps right up to the offering box!)
  colliders.push(
    boxCollider(SHRINE_X, hallZ - 0.5, 15.6, 10.6, SHRINE_Y - 1, SHRINE_Y + 12),
  )

  // Stone Toro Lanterns lighting the Grand Staircase landings & Summit Courtyard!
  const shrineLanternCoords = [
    [-3.6, -24.5],
    [3.6, -24.5],
    [-3.7, -43.5],
    [3.7, -43.5],
    [-3.7, -61.5],
    [3.7, -61.5],
    [-4.6, -77.6],
    [4.6, -77.6],
    [-5.8, -87.4],
    [5.8, -87.4],
  ]
  for (const [lx, lz] of shrineLanternCoords) {
    const ly = getVillageHeight(lx, lz)
    const toro = buildStoneLantern(graniteMat, lanternGlowMat, 1.05)
    toro.position.set(lx, ly - 0.08, lz)
    shrineGroup.add(toro)
    colliders.push(circleCollider(lx, lz, 0.55, ly - 1, ly + 3))
    toroSources.push({ x: lx, y: ly + 2.25, z: lz, intensity: 24, distance: 28 })
  }

  // Pinned hero sanctuary light so the Highland Anime Prayer Shrine glows warmly across the entire valley at night!
  toroSources.push({
    x: SHRINE_X,
    y: SHRINE_Y + 4.4,
    z: hallZ + 6.4,
    intensity: 38,
    distance: 40,
    pinned: true,
  })
  // Pinned mid-staircase glow so the giant Torii stairway shines down the mountain at night!
  toroSources.push({
    x: SHRINE_X,
    y: 19.5,
    z: -52,
    intensity: 28,
    distance: 32,
    pinned: true,
  })

  return { group: shrineGroup, stepCount: stepPositions.length }
}

export function buildVillageWorld() {
  const root = new T.Group()
  const rand = random(5002)
  const tex = getTextures()
  const colliders = []
  const lanternPoints = []

  // 1) Terraced Japanese mountain valley terrain with mossy hillsides, stone path & wet glossy riverbanks
  const segs = 196
  const geo = new T.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segs, segs).rotateX(
    -Math.PI / 2,
  )
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getVillageTerrainHeight(pos.getX(i), pos.getZ(i)))
  }
  geo.computeVertexNormals()

  const landMat = new T.MeshStandardNodeMaterial()
  const grain = mx_noise_float(p.mul(0.45))
    .mul(0.5)
    .add(mx_noise_float(p.mul(2.1)).mul(0.25))
  const moss = mix(
    color(0x3a5b2c),
    color(0x5c7538),
    grain.mul(0.55).add(0.5).clamp(),
  )
  const earth = mix(
    color(0x5b4c39),
    color(0x7c6a53),
    grain.mul(0.45).add(0.5).clamp(),
  )
  const slopeRock = smoothstep(0.66, 0.88, normalWorld.y).oneMinus()
  let groundCol = mix(moss, earth, slopeRock.mul(0.75))

  const wetEdge = smoothstep(WATER_Y + 0.9, WATER_Y - 0.1, p.y).mul(
    smoothstep(WATER_Y - 0.8, WATER_Y - 0.15, p.y),
  )
  groundCol = mix(groundCol, groundCol.mul(0.42), wetEdge)
  landMat.colorNode = groundCol.mul(grain.mul(0.18).add(0.92))
  landMat.roughnessNode = mix(float(0.91), float(0.14), wetEdge)

  const terrainMesh = new T.Mesh(geo, landMat)
  terrainMesh.receiveShadow = true
  terrainMesh.castShadow = true
  root.add(terrainMesh)

  // 2) Kyoto Stone Flagstone Shrine Path (ishidatami) split cleanly at the bridge -> meets the Grand Staircase!
  const stonePathMat = new T.MeshStandardNodeMaterial({
    map: tex.jpStone.map,
    normalMap: tex.jpStone.normal,
    roughness: 0.84,
  })
  const buildPathSegment = (zStart, zEnd, lengthSegs = 48) => {
    const len = Math.abs(zEnd - zStart)
    const pGeo = new T.PlaneGeometry(4.4, len, 8, lengthSegs).rotateX(-Math.PI / 2)
    const pp = pGeo.attributes.position
    const zMid = (zStart + zEnd) * 0.5
    for (let i = 0; i < pp.count; i++) {
      const lx = pp.getX(i)
      const lz = pp.getZ(i) + zMid
      const distEnd = Math.min(
        Math.abs(lz - BRIDGE_Z_SOUTH),
        Math.abs(lz - BRIDGE_Z_NORTH),
      )
      const pull = 1 - T.MathUtils.smoothstep(distEnd, 0, 8.5)
      const cx = T.MathUtils.lerp(pathCenterX(lz), BRIDGE_X, pull)
      const wx = cx + lx
      const h = getVillageTerrainHeight(wx, lz)
      const endTaper = 1 - T.MathUtils.smoothstep(distEnd, 0, 1.4)
      pp.setX(i, wx)
      pp.setY(i, T.MathUtils.lerp(h + 0.08, 2.16, endTaper))
      pp.setZ(i, lz)
    }
    pGeo.computeVertexNormals()
    const m = new T.Mesh(pGeo, stonePathMat)
    m.receiveShadow = true
    root.add(m)
  }
  buildPathSegment(BRIDGE_Z_SOUTH - 0.15, 74, 48) // Southern festival street to bridge
  buildPathSegment(STAIR_Z_START, BRIDGE_Z_NORTH + 0.15, 22) // North bridge end directly to foot of Grand Staircase

  // Shared Japanese Architectural Materials
  const kawaraMat = new T.MeshStandardNodeMaterial({
    map: tex.kawara.map,
    normalMap: tex.kawara.normal,
    roughness: 0.56,
    metalness: 0.14,
  })
  const machiyaMat = new T.MeshStandardNodeMaterial({
    map: tex.machiyaWall.map,
    normalMap: tex.machiyaWall.normal,
    roughness: 0.86,
  })
  const plasterMat = new T.MeshStandardNodeMaterial({
    map: tex.plaster.map,
    normalMap: tex.plaster.normal,
    roughness: 0.9,
  })
  const darkTimberMat = new T.MeshStandardNodeMaterial({
    map: tex.yakisugi.map,
    normalMap: tex.yakisugi.normal,
    roughness: 0.78,
  })
  const vermilionMat = new T.MeshStandardNodeMaterial({
    color: 0xb82e1e,
    roughness: 0.44,
    metalness: 0.08,
  })
  const darkCapMat = new T.MeshStandardNodeMaterial({
    color: 0x22262b,
    roughness: 0.52,
    metalness: 0.25,
  })
  const graniteMat = new T.MeshStandardNodeMaterial({
    map: tex.granite.map,
    normalMap: tex.granite.normal,
    roughness: 0.86,
    color: 0x9b978c,
  })
  const goldMat = new T.MeshStandardNodeMaterial({
    color: 0xd9a845,
    roughness: 0.28,
    metalness: 0.82,
  })
  const shojiMat = new T.MeshStandardNodeMaterial({
    map: tex.shoji.map,
    normalMap: tex.shoji.normal,
    roughness: 0.72,
  })
  shojiMat.emissiveNode = texture(tex.shoji.emissive).rgb.mul(
    lamps.mul(1.85).add(0.12),
  )

  const lanternGlowMat = new T.MeshStandardNodeMaterial({ roughness: 0.35 })
  lanternGlowMat.colorNode = color(0xfff0d4)
  lanternGlowMat.emissiveNode = color(0xffaa4c).mul(lamps.mul(3.4).add(0.35))

  const chochinMat = new T.MeshStandardNodeMaterial({ roughness: 0.55 })
  chochinMat.colorNode = color(0xd8442a)
  chochinMat.emissiveNode = color(0xff7838).mul(lamps.mul(2.4).add(0.22))

  // 3) Vermilion Arched Taiko-bashi Japanese Drum Bridge spanning the river!
  const bridgeX = BRIDGE_X
  const bridgeZ = BRIDGE_Z
  const bridgeGroup = new T.Group()
  bridgeGroup.position.set(bridgeX, WATER_Y + 0.15, bridgeZ)
  root.add(bridgeGroup)

  const bridgeSpan = BRIDGE_SPAN
  const bridgeW = BRIDGE_W
  const deckSegs = 14
  for (let i = 0; i < deckSegs; i++) {
    const t = (i + 0.5) / deckSegs - 0.5
    const zPos = t * bridgeSpan
    const archY = Math.cos(t * Math.PI) * 2.15 + 1.05
    const slopeAngle = Math.sin(t * Math.PI) * 0.4
    const plank = new T.Mesh(
      new T.BoxGeometry(bridgeW, 0.3, bridgeSpan / deckSegs + 0.14),
      darkTimberMat,
    )
    plank.position.set(0, archY, zPos)
    plank.rotation.x = slopeAngle
    plank.castShadow = plank.receiveShadow = true
    bridgeGroup.add(plank)

    for (const sx of [-1, 1]) {
      const rail = new T.Mesh(
        new T.BoxGeometry(0.18, 0.16, bridgeSpan / deckSegs + 0.16),
        vermilionMat,
      )
      rail.position.set(sx * (bridgeW * 0.5 - 0.12), archY + 1.02, zPos)
      rail.rotation.x = slopeAngle
      rail.castShadow = true
      bridgeGroup.add(rail)

      if (i % 2 === 0 || i === deckSegs - 1) {
        const post = new T.Mesh(new T.BoxGeometry(0.2, 1.15, 0.2), vermilionMat)
        post.position.set(sx * (bridgeW * 0.5 - 0.12), archY + 0.56, zPos)
        post.castShadow = true
        bridgeGroup.add(post)
        const cap = new T.Mesh(new T.SphereGeometry(0.14, 8, 6), goldMat)
        cap.position.set(sx * (bridgeW * 0.5 - 0.12), archY + 1.2, zPos)
        bridgeGroup.add(cap)
      }
    }
  }
  for (const pz of [-4.2, 4.2]) {
    for (const sx of [-1.8, 1.8]) {
      const pile = new T.Mesh(
        new T.CylinderGeometry(0.22, 0.25, 3.8, 8),
        darkTimberMat,
      )
      pile.position.set(sx, 0.2, pz)
      pile.castShadow = true
      bridgeGroup.add(pile)
    }
  }
  colliders.push(
    boxCollider(
      bridgeX - bridgeW * 0.52,
      bridgeZ,
      0.45,
      bridgeSpan,
      WATER_Y,
      WATER_Y + 6,
    ),
    boxCollider(
      bridgeX + bridgeW * 0.52,
      bridgeZ,
      0.45,
      bridgeSpan,
      WATER_Y,
      WATER_Y + 6,
    ),
  )

  const toroSources = [
    // Pinned hero lights on Taiko-bashi Bridge & Eastern Hilltop Pagoda
    { x: bridgeX, y: WATER_Y + 4.4, z: bridgeZ, intensity: 30, distance: 30, pinned: true },
  ]

  // 4) Towering High-Staircase Anime Prayer Shrine (Takamine Jinja) at the northern summit!
  const shrine = buildAnimeHighlandShrine(root, {
    graniteMat,
    kawaraMat,
    plasterMat,
    darkTimberMat,
    vermilionMat,
    darkCapMat,
    goldMat,
    shojiMat,
    lanternGlowMat,
    chochinMat,
    colliders,
    toroSources,
  })

  // 5) Scenic 3-Tiered Japanese Pagoda (Sanju-no-to) on the eastern sakura ridge!
  const pagX = PAGODA_X
  const pagZ = PAGODA_Z
  const pagY = getVillageHeight(pagX, pagZ)
  const pagoda = new T.Group()
  pagoda.position.set(pagX, pagY - 0.2, pagZ)
  root.add(pagoda)

  const kidan = new T.Mesh(new T.BoxGeometry(10.8, 1.5, 10.8), graniteMat)
  kidan.position.y = 0.75
  kidan.castShadow = kidan.receiveShadow = true
  pagoda.add(kidan)

  let curY = 1.5
  const tierSizes = [7.4, 5.8, 4.4]
  const tierHeights = [4.2, 3.6, 3.2]
  for (let t = 0; t < 3; t++) {
    const sz = tierSizes[t]
    const th = tierHeights[t]
    const core = new T.Mesh(new T.BoxGeometry(sz, th, sz), plasterMat)
    core.position.y = curY + th * 0.5
    core.castShadow = core.receiveShadow = true
    pagoda.add(core)

    for (const cx of [-1, 0, 1]) {
      for (const cz of [-1, 1]) {
        const col = new T.Mesh(
          new T.CylinderGeometry(0.18, 0.2, th, 8),
          vermilionMat,
        )
        col.position.set(cx * sz * 0.46, curY + th * 0.5, cz * sz * 0.51)
        col.castShadow = true
        pagoda.add(col)
      }
    }
    if (t === 0) {
      const shojiDoor = new T.Mesh(new T.PlaneGeometry(3.2, 3.0), shojiMat)
      shojiDoor.position.set(0, curY + 1.65, sz * 0.505)
      pagoda.add(shojiDoor)
    }

    const eaveW = sz + 3.8
    const eaveH = t === 2 ? 2.8 : 1.7
    const eave = new T.Mesh(
      new T.ConeGeometry(eaveW * 0.72, eaveH, 4).rotateY(Math.PI / 4),
      kawaraMat,
    )
    eave.position.y = curY + th + eaveH * 0.4
    eave.castShadow = eave.receiveShadow = true
    pagoda.add(eave)
    const trim = new T.Mesh(
      new T.BoxGeometry(sz + 2.4, 0.26, sz + 2.4),
      vermilionMat,
    )
    trim.position.y = curY + th - 0.1
    pagoda.add(trim)
    curY += th + (t === 2 ? eaveH : 0.95)
  }
  const spire = new T.Mesh(
    new T.CylinderGeometry(0.06, 0.2, 4.8, 8),
    goldMat,
  )
  spire.position.y = curY + 2.1
  spire.castShadow = true
  pagoda.add(spire)
  colliders.push(boxCollider(pagX, pagZ, 11.2, 11.2, pagY - 2, pagY + 22))
  toroSources.push({
    x: pagX,
    y: pagY + 4.8,
    z: pagZ + 5.8,
    intensity: 34,
    distance: 34,
    pinned: true,
  })

  // 6) Traditional Kyoto Machiya / Minka Wooden Houses along the village river & hillside!
  const houseSpots = [
    [-26, 20, 0.16],
    [-22, 30, -0.18],
    [22, 26, 0.24],
    [28, 15, -0.2],
    [-32, 12, 0.3],
    [34, 6, -0.32],
    [-24, -22, -0.2],
    [-19, -34, 0.12],
    [18, -24, -0.15],
    [30, -18, 0.25],
    [22, -34, -0.22],
    [-28, -44, 0.2],
    [-42, -16, 0.32],
    [42, -10, -0.28],
    [-18, 46, 0.15],
    [20, 44, -0.2],
    [36, 30, -0.15],
    [-36, 32, 0.22],
    [42, -30, -0.18],
    [-32, -58, 0.15],
  ]

  for (const [hx, hz, rot] of houseSpots) {
    const hy = getVillageHeight(hx, hz)
    if (hy < WATER_Y + 0.8) continue
    const w = 6.8 + rand() * 3.0
    const d = 5.4 + rand() * 2.0
    const stories = rand() < 0.45 ? 2 : 1
    const h = stories === 2 ? 5.6 + rand() * 0.9 : 3.5 + rand() * 0.6

    const house = new T.Group()
    house.position.set(hx, hy - 0.3, hz)
    house.rotation.y = rot

    const base = new T.Mesh(
      new T.BoxGeometry(w + 0.4, 0.65, d + 0.4),
      graniteMat,
    )
    base.position.y = 0.32
    base.receiveShadow = true
    house.add(base)

    const body = new T.Mesh(new T.BoxGeometry(w, h, d), machiyaMat)
    body.position.y = h * 0.5 + 0.45
    body.castShadow = body.receiveShadow = true
    house.add(body)

    const hisashi = new T.Mesh(
      new T.BoxGeometry(w + 0.8, 0.18, 1.3),
      kawaraMat,
    )
    hisashi.position.set(0, 2.75, d * 0.5 + 0.55)
    hisashi.rotation.x = 0.28
    hisashi.castShadow = true
    house.add(hisashi)

    const roof = buildJapaneseRoof(
      w,
      d,
      2.3 + rand() * 0.7,
      kawaraMat,
      plasterMat,
    )
    roof.position.y = h + 0.42
    house.add(roof)

    for (const side of [-1, 1]) {
      const shojiPane = new T.Mesh(new T.PlaneGeometry(w * 0.56, 1.85), shojiMat)
      shojiPane.position.set(0, 1.65, side * (d * 0.5 + 0.04))
      if (side < 0) shojiPane.rotation.y = Math.PI
      house.add(shojiPane)

      if (stories === 2) {
        const upPane = new T.Mesh(new T.PlaneGeometry(w * 0.48, 1.45), shojiMat)
        upPane.position.set(0, 4.4, side * (d * 0.5 + 0.04))
        if (side < 0) upPane.rotation.y = Math.PI
        house.add(upPane)
      }
    }

    const lantern = new T.Mesh(
      new T.CylinderGeometry(0.18, 0.18, 0.48, 10),
      chochinMat,
    )
    lantern.position.set(w * 0.34, 2.25, d * 0.5 + 0.7)
    house.add(lantern)

    root.add(house)
    const bound = Math.max(w, d) * 0.95
    colliders.push(boxCollider(hx, hz, bound, bound, hy - 1, hy + h + 4))
  }

  // 7) Japanese Summer Festival (Natsu Matsuri): Yatai Stalls + Overhead Chochin Garlands!
  const festivalProps = buildFestivalProps(root, {
    getHeight: getVillageHeight,
    pathCenterX,
    darkTimberMat,
    plasterMat,
    vermilionMat,
    chochinMat,
    goldMat,
    colliders,
    toroSources,
  })

  // 8) Carved Stone Toro Lanterns along the river embankment, bridge, and village road
  const toroCoords = [
    [bridgeX - 3.6, bridgeZ + 9.2],
    [bridgeX + 3.6, bridgeZ + 9.2],
    [bridgeX - 3.6, bridgeZ - 9.2],
    [bridgeX + 3.6, bridgeZ - 9.2],
    [pathCenterX(18) - 3.1, 18],
    [pathCenterX(18) + 3.1, 18],
    [pathCenterX(34) - 3.1, 34],
    [pathCenterX(34) + 3.1, 34],
    [-16, riverCenterZ(-16) + 8.5],
    [18, riverCenterZ(18) + 8.5],
    [pagX - 6, pagZ + 7],
    [pagX + 6, pagZ + 7],
  ]
  for (const [lx, lz] of toroCoords) {
    const ly = getVillageHeight(lx, lz)
    const toro = buildStoneLantern(graniteMat, lanternGlowMat, 1.0)
    toro.position.set(lx, ly - 0.1, lz)
    root.add(toro)
    colliders.push(circleCollider(lx, lz, 0.55, ly - 1, ly + 3))
    toroSources.push({ x: lx, y: ly + 2.15, z: lz, intensity: 22, distance: 26 })
    if (Math.abs(lz - riverCenterZ(lx)) < 16) {
      lanternPoints.push([lx, lz, 11])
    }
  }
  const nightLights = createLightPool(root, {
    sources: toroSources,
    count: 8,
    color: 0xffb35a,
    maxIntensity: 26,
    distance: 30,
    decay: 1.48,
  })

  // 9) Floating Nighttime Sky Lanterns + Anime Hanabi Fireworks Festival!
  const skyLanterns = createSkyLanterns(root, 88)
  const fireworks = createAnimeFireworks(root)

  // 10) Island-WebGPU Style Reflective Japanese Koi River (planar reflector + ripples + lantern shimmer!)
  createReflectiveWater(root, {
    geometry: new T.PlaneGeometry(WORLD_SIZE * 0.92, 46).rotateX(-Math.PI / 2),
    x: 0,
    y: WATER_Y,
    z: -4,
    flowDir: [0.98, 0.18],
    flowSpeed: 0.45,
    deepColor: 0x10353b,
    shallowColor: 0x387464,
    waveStrength: 0.58,
    reflectStrength: 0.85,
    glitterStrength: 1.05,
    depthFunc: getVillageTerrainHeight,
    worldSize: WORLD_SIZE,
    foamStrength: 0.3,
    lanternPoints: lanternPoints.slice(0, 6),
  })

  // 11) Nanite-Style Virtualized Multi-LOD Japanese Forest (Sakura, Momiji, Sugi, Kuromatsu & Bamboo Grove!)
  const treeInstances = []
  const tooCloseToKeepClear = (x, z) => {
    // Keep southern festival street & Yatai zone completely open
    if (Math.abs(x - pathCenterX(z)) < 10.2 && z > 6 && z < 46) return true
    if (Math.abs(x - pathCenterX(z)) < 5.8 && z > -24 && z < 68) return true
    // Keep Grand Shrine Staircase corridor clear
    if (Math.abs(x - SHRINE_X) < 8.4 && z <= -16 && z >= -79) return true
    // Keep Summit Anime Prayer Shrine Courtyard clear
    if (Math.abs(x - SHRINE_X) < 19.5 && z < -76 && z > -108) return true
    if (Math.hypot(x - pagX, z - pagZ) < 12.8) return true
    if (Math.hypot(x - bridgeX, z - bridgeZ) < 10.5) return true
    for (const [hx, hz] of houseSpots) {
      if (Math.hypot(x - hx, z - hz) < 8.5) return true
    }
    return false
  }

  // Curated hero Sakura, Momiji, Kuromatsu & Sugi framing the bridge, staircase, Shrine summit & Pagoda
  const heroTrees = [
    { species: 'sakura', x: bridgeX - 9.5, z: bridgeZ + 7.5, scale: 1.15 },
    { species: 'sakura', x: bridgeX + 10.2, z: bridgeZ - 7.8, scale: 1.2 },
    { species: 'momiji', x: bridgeX + 11.5, z: bridgeZ + 8.4, scale: 1.1 },
    { species: 'momiji', x: bridgeX - 11.8, z: bridgeZ - 8.2, scale: 1.15 },
    // Flanking the Grand Staircase climbs with blooming cherry & red maple
    { species: 'sakura', x: -10.5, z: -36, scale: 1.25 },
    { species: 'momiji', x: 10.5, z: -38, scale: 1.2 },
    { species: 'sakura', x: 10.8, z: -56, scale: 1.25 },
    { species: 'momiji', x: -10.8, z: -58, scale: 1.22 },
    // Majestic sacred Sakura & towering Sugi cedars framing the Summit Prayer Shrine!
    { species: 'sakura', x: -20.5, z: -86, scale: 1.35 },
    { species: 'sakura', x: 20.5, z: -86, scale: 1.35 },
    { species: 'momiji', x: -21.0, z: -98, scale: 1.28 },
    { species: 'momiji', x: 21.0, z: -98, scale: 1.28 },
    { species: 'sugi', x: -14.0, z: -110, scale: 1.32 },
    { species: 'sugi', x: 0.0, z: -112, scale: 1.38 },
    { species: 'sugi', x: 14.0, z: -110, scale: 1.32 },
    // Framing the Eastern Hilltop Pagoda
    { species: 'kuromatsu', x: pagX - 12.5, z: pagZ - 6, scale: 1.15 },
    { species: 'sakura', x: pagX + 12.5, z: pagZ + 4, scale: 1.2 },
  ]
  for (const h of heroTrees) {
    const y = getVillageTerrainHeight(h.x, h.z)
    if (y > WATER_Y + 0.35) {
      treeInstances.push({ ...h, y: y - 0.15, rotY: rand() * Math.PI * 2 })
    }
  }

  // Serene Arashiyama Bamboo Grove on the western slope (X: -54..-24, Z: -10..+24)
  for (let i = 0; i < 165; i++) {
    const bx = -54 + rand() * 30
    const bz = -10 + rand() * 34
    if (Math.hypot(bx + 36, bz - 8) < 4.2) continue
    if (tooCloseToKeepClear(bx, bz)) continue
    const by = getVillageHeight(bx, bz)
    if (by < WATER_Y + 1.0) continue
    treeInstances.push({
      species: 'bamboo',
      x: bx,
      y: by - 0.12,
      z: bz,
      scale: 0.85 + rand() * 0.45,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.08,
      tiltZ: (rand() - 0.5) * 0.08,
    })
  }

  // Hillside forest: Sakura, Momiji, Sugi cedars & Kuromatsu pines across the entire valley
  for (let attempt = 0; attempt < 2200 && treeInstances.length < 590; attempt++) {
    const x = (rand() - 0.5) * 280
    const z = (rand() - 0.5) * 280
    if (tooCloseToKeepClear(x, z)) continue
    if (x > -55 && x < -23 && z > -11 && z < 25) continue
    const y = getVillageTerrainHeight(x, z)
    if (y < WATER_Y + 0.7 || y > 40) continue

    const roll = rand()
    const species =
      y > 18
        ? roll < 0.56
          ? 'sugi'
          : roll < 0.78
            ? 'momiji'
            : 'sakura'
        : roll < 0.34
          ? 'sakura'
          : roll < 0.62
            ? 'momiji'
            : roll < 0.82
              ? 'kuromatsu'
              : 'sugi'
    treeInstances.push({
      species,
      x,
      y: y - 0.15,
      z,
      scale: 0.78 + rand() * 0.52,
      stretch: 0.92 + rand() * 0.18,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.06,
      tiltZ: (rand() - 0.5) * 0.06,
    })
  }

  const naniteForest = createNaniteForest({
    parent: root,
    instances: treeInstances,
    variants: 3,
    seed: 5002,
    clockNode: clock,
    sunNode: sun,
    daylightNode: daylight,
    lodPixels: [160, 62, 20],
    shadowProxyRange: 120,
    cellSize: 34,
  })
  colliders.push(...naniteForest.colliders)

  // 12) Curated Non-Clipping Japanese Vistas (including the towering Shrine Steps & Highland Prayer Shrine!)
  const v1x = pathCenterX(21.5) + 2.2
  const v1z = 21.5
  const v2x = SHRINE_X
  const v2z = -21.5
  const v4x = -36
  const v4z = 8

  const vistas = [
    {
      name: 'Festival & Bridge',
      pos: [v1x, getVillageHeight(v1x, v1z) + 3.1, v1z],
      target: [0, 26, -68],
    },
    {
      name: 'Shrine Steps',
      pos: [v2x, getVillageHeight(v2x, v2z) + 2.15, v2z],
      target: [SHRINE_X, SHRINE_Y + 6.0, -90],
    },
    {
      name: 'Prayer Shrine',
      pos: [SHRINE_X, SHRINE_Y + 2.55, -79.6],
      target: [SHRINE_X, SHRINE_Y + 5.15, -94.2],
    },
    {
      name: 'Shrine Overlook',
      pos: [SHRINE_X + 10.8, SHRINE_Y + 2.4, -80.2],
      target: [bridgeX + 4, 14, -18],
    },
    {
      name: 'Bamboo Grove',
      pos: [v4x, getVillageHeight(v4x, v4z) + 2.4, v4z],
      target: [bridgeX, WATER_Y + 6.5, -26],
    },
  ]

  // Elevated, wide, obstruction-free cinematic camera path sweeping smoothly above village, bridge, Pagoda & Highland Shrine!
  const safeAir = (x, z, air) => [x, getVillageHeight(x, z) + air, z]
  const cinematicPath = [
    safeAir(pathCenterX(30) + 3, 30, 14.5),
    safeAir(24, 4, 15.5),
    safeAir(18, -32, 18.5),
    safeAir(14, -76, 12.5),
    safeAir(-16, -74, 13.5),
    safeAir(-32, -16, 17.0),
  ]
  const cinematicLook = [
    [bridgeX, WATER_Y + 8, -28],
    [SHRINE_X, SHRINE_Y + 4, -84],
    [SHRINE_X, SHRINE_Y + 4, -92],
    [SHRINE_X, SHRINE_Y + 3.5, -94],
    [bridgeX + 6, 12, -26],
    [bridgeX, WATER_Y + 6, -16],
  ]

  // World-space crepuscular sunray anchors over the river, Grand Staircase, Prayer Shrine, Pagoda & Bamboo Grove
  const beamAnchors = [
    { x: bridgeX, y: 12, z: bridgeZ, width: 18, length: 125, strength: 1.05 },
    { x: SHRINE_X, y: 20, z: -48, width: 18, length: 138, strength: 1.12 },
    { x: SHRINE_X, y: SHRINE_Y + 8, z: -88, width: 26, length: 160, strength: 1.2 },
    { x: pagX, y: pagY + 8, z: pagZ + 4, width: 22, length: 145, strength: 1.08 },
    { x: -38, y: 14, z: 4, width: 16, length: 120, strength: 0.95 },
    { x: -20, y: 22, z: -56, width: 22, length: 140, strength: 1.0 },
  ]

  function update(dt, camera) {
    nightLights.update(camera)
    skyLanterns.update()
    fireworks.update(dt)
    if (camera) {
      naniteForest.update(
        camera,
        typeof innerHeight === 'number' ? innerHeight : 900,
      )
    }
  }

  return {
    id: 'village',
    label: 'Village',
    subtitle: 'Japanese Matsuri Valley & Highland Shrine',
    root,
    getHeight: getVillageHeight,
    colliders,
    spawn: [pathCenterX(28), getVillageHeight(pathCenterX(28), 28) + 1.85, 28],
    spawnYaw: 0.08,
    vistas,
    cinematicPath,
    cinematicLook,
    beamAnchors,
    naniteForest,
    shrine,
    skyLanterns,
    fireworks,
    festivalProps,
    update,
  }
}
