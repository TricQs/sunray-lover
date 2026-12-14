import * as T from 'three/webgpu'
import {
  positionWorld as p,
  normalWorld,
  vec3,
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
import { boxCollider, circleCollider } from '../collision.js'

const WORLD_SIZE = 380
const WATER_Y = 0.85

// Main flagstone shrine path (ishidatami) meandering north-south
function pathCenterX(z) {
  return Math.sin(z * 0.03) * 10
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

// Raw ground/riverbed terrain height (keeps the river deep and completely open under the bridge)
export function getVillageTerrainHeight(x, z) {
  const riverDist = Math.abs(z - riverCenterZ(x))
  const riverCut = -2.8 * (1 - T.MathUtils.smoothstep(riverDist, 4.5, 14.5))

  const r = Math.hypot(x, z)
  const outerHills = T.MathUtils.smoothstep(r, 48, 150) * 38
  const gentleRoll =
    fbm2D(x + 13, z - 9, 46, 3, 211) * 10.5 +
    fbm2D(x, z, 15, 2, 241) * 2.1

  // Shrine hillside rises gracefully north of the river (-Z) toward the hilltop Pagoda
  const northShrineRise = T.MathUtils.smoothstep(-z, 14, 78) * 15.5
  const pathDist = Math.abs(x - pathCenterX(z))
  const pathFlat = 1 - T.MathUtils.smoothstep(pathDist, 2.8, 7.8)

  let h =
    2.75 +
    riverCut +
    northShrineRise +
    outerHills +
    gentleRoll * (0.42 + outerHills * 0.025)

  // Flat hilltop plaza for the 3-tiered Pagoda at (x = 4, z = -66)
  const pagodaPlaza = 1 - T.MathUtils.smoothstep(Math.hypot(x - 4, z + 66), 7, 16)
  h = T.MathUtils.lerp(h, 19.2, pagodaPlaza * 0.92)

  // Grade ONLY the north & south riverbank bridge abutments (riverDist 6.5..12.5) to meet bridge ends cleanly,
  // leaving the river channel directly underneath the bridge deep and open!
  const abutBand =
    T.MathUtils.smoothstep(riverDist, 6.2, 8.0) *
    (1 - T.MathUtils.smoothstep(riverDist, 8.6, 12.8))
  const abutX = 1 - T.MathUtils.smoothstep(Math.abs(x - BRIDGE_X), 2.8, 6.8)
  const bankBlend = abutBand * abutX
  h = T.MathUtils.lerp(h, 2.16, bankBlend * 0.92)
  // Gentle path leveling only away from the river channel
  const dryPath = pathFlat * T.MathUtils.smoothstep(riverDist, 7.2, 11.0)
  h = T.MathUtils.lerp(h, Math.max(h, 2.2), dryPath * 0.35)

  return Math.max(-1.8, h)
}

// Walkable surface height: follows the arched Taiko-bashi bridge deck when crossing the river!
export function getVillageHeight(x, z) {
  const ground = getVillageTerrainHeight(x, z)
  const deck = getBridgeDeckY(x, z)
  return deck !== null ? Math.max(ground, deck) : ground
}

// Traditional curved-eave Japanese kawara gable roof (iriyoma silhouette)
function buildJapaneseRoof(w, d, pitchH, roofMat, trimMat) {
  const g = new T.Group()
  const hw = w * 0.5 + 0.85
  const hd = d * 0.5 + 0.95
  // Two gently sweeping curved roof slopes (slight concave Japanese sori curve)
  for (const side of [-1, 1]) {
    const segs = 5
    const geo = new T.PlaneGeometry(w + 1.7, Math.hypot(hd, pitchH), 2, segs)
    const pa = geo.attributes.position
    for (let i = 0; i < pa.count; i++) {
      const ly = pa.getY(i)
      const t = (ly / Math.hypot(hd, pitchH)) + 0.5 // 0 eave -> 1 ridge
      // Concave upward sweep near the eaves (sori)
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
  // White shikkui gable infill triangles at ±X ends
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

  // Ridge beam (mune) with upturned onigawara finials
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
  // Stone pillar bases (kamebara)
  for (const sx of [-1, 1]) {
    const base = new T.Mesh(new T.CylinderGeometry(0.28 * scale, 0.34 * scale, 0.72 * scale, 10), stoneMat)
    base.position.set(sx * span * 0.5, 0.36 * scale, 0)
    base.castShadow = base.receiveShadow = true
    g.add(base)

    const pillar = new T.Mesh(new T.CylinderGeometry(0.19 * scale, 0.23 * scale, h, 10), vermilionMat)
    pillar.position.set(sx * span * 0.5, h * 0.5, 0)
    pillar.rotation.z = sx * 0.035
    pillar.castShadow = pillar.receiveShadow = true
    g.add(pillar)
  }
  // Lower tie beam (nuki)
  const nuki = new T.Mesh(new T.BoxGeometry(span * 1.38, 0.28 * scale, 0.22 * scale), vermilionMat)
  nuki.position.set(0, h * 0.81, 0)
  nuki.castShadow = true
  g.add(nuki)
  // Upper lintel (kasagi) with sweeping upturned ends + dark charcoal cap
  const kasagi = new T.Mesh(new T.BoxGeometry(span * 1.56, 0.34 * scale, 0.46 * scale), vermilionMat)
  kasagi.position.set(0, h * 0.99, 0)
  kasagi.castShadow = true
  g.add(kasagi)
  const cap = new T.Mesh(new T.BoxGeometry(span * 1.62, 0.16 * scale, 0.54 * scale), darkCapMat)
  cap.position.set(0, h * 1.04, 0)
  cap.castShadow = true
  g.add(cap)
  for (const sx of [-1, 1]) {
    const tip = new T.Mesh(new T.BoxGeometry(0.65 * scale, 0.26 * scale, 0.52 * scale), darkCapMat)
    tip.position.set(sx * span * 0.84, h * 1.07, 0)
    tip.rotation.z = sx * 0.26
    g.add(tip)
  }
  // Center shrine tablet (gakuzuka)
  const tablet = new T.Mesh(new T.BoxGeometry(0.46 * scale, 0.72 * scale, 0.16 * scale), darkCapMat)
  tablet.position.set(0, h * 0.9, 0)
  g.add(tablet)
  return g
}

// Carved Japanese Granite Stone Lantern (Toro) with glowing warm firebox
function buildStoneLantern(stoneMat, glowMat, scale = 1) {
  const g = new T.Group()
  const base = new T.Mesh(new T.CylinderGeometry(0.32 * scale, 0.42 * scale, 0.36 * scale, 6), stoneMat)
  base.position.y = 0.18 * scale
  const post = new T.Mesh(new T.CylinderGeometry(0.14 * scale, 0.18 * scale, 1.15 * scale, 8), stoneMat)
  post.position.y = 0.86 * scale
  const platform = new T.Mesh(new T.CylinderGeometry(0.38 * scale, 0.26 * scale, 0.22 * scale, 6), stoneMat)
  platform.position.y = 1.5 * scale
  const firebox = new T.Mesh(new T.BoxGeometry(0.32 * scale, 0.36 * scale, 0.32 * scale), glowMat)
  firebox.position.y = 1.78 * scale
  const cap = new T.Mesh(new T.ConeGeometry(0.58 * scale, 0.44 * scale, 6), stoneMat)
  cap.position.y = 2.15 * scale
  const finial = new T.Mesh(new T.SphereGeometry(0.1 * scale, 8, 6), stoneMat)
  finial.position.y = 2.42 * scale
  for (const m of [base, post, platform, cap, finial]) {
    m.castShadow = m.receiveShadow = true
  }
  g.add(base, post, platform, firebox, cap, finial)
  return g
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
  const moss = mix(color(0x3a5b2c), color(0x5c7538), grain.mul(0.55).add(0.5).clamp())
  const earth = mix(color(0x5b4c39), color(0x7c6a53), grain.mul(0.45).add(0.5).clamp())
  const slopeRock = smoothstep(0.66, 0.88, normalWorld.y).oneMinus()
  let groundCol = mix(moss, earth, slopeRock.mul(0.75))

  // Glossy wet mossy shoreline stones right next to the river (WATER_Y = 0.85)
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

  // 2) Kyoto Stone Flagstone Shrine Path (ishidatami) split cleanly at the bridge — ZERO road under the bridge!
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
      // Gently pull road center right into BRIDGE_X as it meets the bridge ends
      const distEnd = Math.min(Math.abs(lz - BRIDGE_Z_SOUTH), Math.abs(lz - BRIDGE_Z_NORTH))
      const pull = 1 - T.MathUtils.smoothstep(distEnd, 0, 8.5)
      const cx = T.MathUtils.lerp(pathCenterX(lz), BRIDGE_X, pull)
      const wx = cx + lx
      const h = getVillageTerrainHeight(wx, lz)
      // Taper the very threshold smoothly to meet the wooden bridge deck at 2.16m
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
  buildPathSegment(BRIDGE_Z_SOUTH - 0.15, 74, 48) // South stone approach up to south foot of bridge
  buildPathSegment(-74, BRIDGE_Z_NORTH + 0.15, 48) // North shrine path starting from north foot of bridge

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
  shojiMat.emissiveNode = texture(tex.shoji.emissive).rgb.mul(lamps.mul(1.85).add(0.12))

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

    // Vermilion curved side beams + railings with bronze giboshi posts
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
  // Wooden pier pilings entering the reflective river
  for (const pz of [-4.2, 4.2]) {
    for (const sx of [-1.8, 1.8]) {
      const pile = new T.Mesh(new T.CylinderGeometry(0.22, 0.25, 3.8, 8), darkTimberMat)
      pile.position.set(sx, 0.2, pz)
      pile.castShadow = true
      bridgeGroup.add(pile)
    }
  }
  // Register bridge handrail colliders so Walk mode stays on the bridge deck
  colliders.push(
    boxCollider(bridgeX - bridgeW * 0.52, bridgeZ, 0.45, bridgeSpan, WATER_Y, WATER_Y + 6),
    boxCollider(bridgeX + bridgeW * 0.52, bridgeZ, 0.45, bridgeSpan, WATER_Y, WATER_Y + 6),
  )

  // 4) Senbon Torii Gate Path leading up the northern shrine slope toward the Pagoda!
  const toriiZs = [-18, -26, -34, -42, -50, -56]
  for (const tz of toriiZs) {
    const tx = pathCenterX(tz)
    const ty = getVillageHeight(tx, tz)
    const torii = buildTorii(vermilionMat, darkCapMat, graniteMat, tz === -18 ? 1.18 : 0.96)
    torii.position.set(tx, ty - 0.15, tz)
    const dx = pathCenterX(tz - 2) - pathCenterX(tz + 2)
    torii.rotation.y = Math.atan2(dx, -4)
    root.add(torii)
    const s = tz === -18 ? 1.18 : 0.96
    const halfSpan = 1.9 * s
    const cosY = Math.cos(torii.rotation.y)
    const sinY = Math.sin(torii.rotation.y)
    colliders.push(
      circleCollider(tx - halfSpan * cosY, tz + halfSpan * sinY, 0.45, ty - 1, ty + 6),
      circleCollider(tx + halfSpan * cosY, tz - halfSpan * sinY, 0.45, ty - 1, ty + 6),
    )
  }

  // 5) Hilltop 3-Tiered Japanese Pagoda (Sanju-no-to) on the sunlit northern ridge!
  const pagX = 4
  const pagZ = -66
  const pagY = getVillageHeight(pagX, pagZ)
  const pagoda = new T.Group()
  pagoda.position.set(pagX, pagY - 0.2, pagZ)
  root.add(pagoda)

  // Stone foundation terrace (kidan)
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

    // Vermilion perimeter columns + glowing shoji center panel on tier 0
    for (const cx of [-1, 0, 1]) {
      for (const cz of [-1, 1]) {
        const col = new T.Mesh(new T.CylinderGeometry(0.18, 0.2, th, 8), vermilionMat)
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

    // Sweeping pagoda eave roof (square pyramid kawara roof)
    const eaveW = sz + 3.8
    const eaveH = t === 2 ? 2.8 : 1.7
    const eave = new T.Mesh(new T.ConeGeometry(eaveW * 0.72, eaveH, 4).rotateY(Math.PI / 4), kawaraMat)
    eave.position.y = curY + th + eaveH * 0.4
    eave.castShadow = eave.receiveShadow = true
    pagoda.add(eave)
    // Vermilion under-eave bracket trim
    const trim = new T.Mesh(new T.BoxGeometry(sz + 2.4, 0.26, sz + 2.4), vermilionMat)
    trim.position.y = curY + th - 0.1
    pagoda.add(trim)
    curY += th + (t === 2 ? eaveH : 0.95)
  }
  // Golden Sorin finial spire reaching skyward
  const spire = new T.Mesh(new T.CylinderGeometry(0.06, 0.2, 4.8, 8), goldMat)
  spire.position.y = curY + 2.1
  spire.castShadow = true
  pagoda.add(spire)
  colliders.push(boxCollider(pagX, pagZ, 11.2, 11.2, pagY - 2, pagY + 22))

  // 6) Traditional Kyoto Machiya / Minka Wooden Houses along the village river & hillside!
  const houseSpots = [
    [-26, 20, 0.16],
    [-16, 28, -0.18],
    [16, 24, 0.24],
    [28, 15, -0.2],
    [-32, 12, 0.3],
    [34, 6, -0.32],
    [-24, -22, -0.2],
    [-14, -34, 0.12],
    [18, -24, -0.15],
    [30, -18, 0.25],
    [22, -40, -0.22],
    [-28, -42, 0.2],
    [-42, -16, 0.32],
    [42, -10, -0.28],
    [-18, 44, 0.15],
    [18, 42, -0.2],
    [36, 30, -0.15],
    [-36, 32, 0.22],
    [34, -46, -0.18],
    [-32, -56, 0.15],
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

    // Granite plinth base + machiya timber/plaster body
    const base = new T.Mesh(new T.BoxGeometry(w + 0.4, 0.65, d + 0.4), graniteMat)
    base.position.y = 0.32
    base.receiveShadow = true
    house.add(base)

    const body = new T.Mesh(new T.BoxGeometry(w, h, d), machiyaMat)
    body.position.y = h * 0.5 + 0.45
    body.castShadow = body.receiveShadow = true
    house.add(body)

    // Lower wooden overhang pent roof (hisashi) on front facade
    const hisashi = new T.Mesh(new T.BoxGeometry(w + 0.8, 0.18, 1.3), kawaraMat)
    hisashi.position.set(0, 2.75, d * 0.5 + 0.55)
    hisashi.rotation.x = 0.28
    hisashi.castShadow = true
    house.add(hisashi)

    // Main curved kawara gable roof
    const roof = buildJapaneseRoof(w, d, 2.3 + rand() * 0.7, kawaraMat, plasterMat)
    roof.position.y = h + 0.42
    house.add(roof)

    // Glowing Shoji sliding windows on front & back facades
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

    // Hanging red paper chochin lantern under front eave
    const lantern = new T.Mesh(new T.CylinderGeometry(0.18, 0.18, 0.48, 10), chochinMat)
    lantern.position.set(w * 0.34, 2.25, d * 0.5 + 0.7)
    house.add(lantern)

    root.add(house)
    const bound = Math.max(w, d) * 0.95
    colliders.push(boxCollider(hx, hz, bound, bound, hy - 1, hy + h + 4))
  }

  // 7) Carved Stone Toro Lanterns along the river embankment, bridge, and Torii path
  const toroCoords = [
    [bridgeX - 3.6, bridgeZ + 9.2],
    [bridgeX + 3.6, bridgeZ + 9.2],
    [bridgeX - 3.6, bridgeZ - 9.2],
    [bridgeX + 3.6, bridgeZ - 9.2],
    [pathCenterX(18) - 3.1, 18],
    [pathCenterX(18) + 3.1, 18],
    [pathCenterX(34) - 3.1, 34],
    [pathCenterX(34) + 3.1, 34],
    [pathCenterX(-22) - 3.2, -22],
    [pathCenterX(-22) + 3.2, -22],
    [pathCenterX(-38) - 3.2, -38],
    [pathCenterX(-38) + 3.2, -38],
    [pathCenterX(-54) - 3.2, -54],
    [pathCenterX(-54) + 3.2, -54],
    [-16, riverCenterZ(-16) + 8.5],
    [18, riverCenterZ(18) + 8.5],
    [-2, -59],
    [10, -59],
  ]
  const toroSources = [
    // Pinned hero lights on Taiko-bashi Bridge & Hilltop Pagoda so they always glow across the valley!
    { x: bridgeX, y: WATER_Y + 4.4, z: bridgeZ, intensity: 30, distance: 30, pinned: true },
    { x: pagX, y: pagY + 4.8, z: pagZ + 5.8, intensity: 34, distance: 34, pinned: true },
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
    count: 7,
    color: 0xffb35a,
    maxIntensity: 24,
    distance: 28,
    decay: 1.5,
  })

  // 8) Island-WebGPU Style Reflective Japanese Koi River (planar reflector + ripples + lantern shimmer!)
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

  // 9) Nanite-Style Virtualized Multi-LOD Japanese Forest (Sakura, Momiji, Sugi, Kuromatsu & Bamboo Grove!)
  const treeInstances = []
  const tooCloseToKeepClear = (x, z) => {
    if (Math.abs(x - pathCenterX(z)) < 5.6 && z > -64 && z < 68) return true
    if (Math.hypot(x - pagX, z - pagZ) < 12.5) return true
    if (Math.hypot(x - bridgeX, z - bridgeZ) < 10.5) return true
    for (const [hx, hz] of houseSpots) {
      if (Math.hypot(x - hx, z - hz) < 8.5) return true
    }
    return false
  }

  // Curated hero Sakura & Momiji overhanging the riverbanks & bridge
  const heroTrees = [
    { species: 'sakura', x: bridgeX - 9.5, z: bridgeZ + 7.5, scale: 1.15 },
    { species: 'sakura', x: bridgeX + 10.2, z: bridgeZ - 7.8, scale: 1.2 },
    { species: 'momiji', x: bridgeX + 11.5, z: bridgeZ + 8.4, scale: 1.1 },
    { species: 'momiji', x: bridgeX - 11.8, z: bridgeZ - 8.2, scale: 1.15 },
    { species: 'sakura', x: -16, z: -60, scale: 1.25 },
    { species: 'sakura', x: 18, z: -62, scale: 1.22 },
    { species: 'kuromatsu', x: -7.5, z: -68, scale: 1.1 },
    { species: 'kuromatsu', x: 15.5, z: -69, scale: 1.15 },
    { species: 'sugi', x: -12, z: -76, scale: 1.15 },
    { species: 'sugi', x: 18, z: -78, scale: 1.2 },
  ]
  for (const h of heroTrees) {
    const y = getVillageHeight(h.x, h.z)
    if (y > WATER_Y + 0.35) {
      treeInstances.push({ ...h, y: y - 0.15, rotY: rand() * Math.PI * 2 })
    }
  }

  // Serene Arashiyama Bamboo Grove on the western slope (X: -54..-24, Z: -10..+24)
  for (let i = 0; i < 165; i++) {
    const bx = -54 + rand() * 30
    const bz = -10 + rand() * 34
    if (Math.hypot(bx + 36, bz - 8) < 4.2) continue // Keep Bamboo Vista clearing open!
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
    if (x > -55 && x < -23 && z > -11 && z < 25) continue // Bamboo grove zone
    const y = getVillageHeight(x, z)
    if (y < WATER_Y + 0.7 || y > 36) continue

    const roll = rand()
    const species =
      y > 14
        ? roll < 0.58
          ? 'sugi'
          : roll < 0.8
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

  // 10) Curated Non-Clipping Japanese Vistas & Collision-Free Cinematic Flythrough
  const v1x = pathCenterX(21.5) + 4.4
  const v1z = 21.5
  const v2x = pathCenterX(-15)
  const v2z = -15
  const v3x = -24
  const v3z = -50
  const v4x = -36
  const v4z = 8

  const vistas = [
    {
      name: 'Taiko Bridge & River',
      pos: [v1x, getVillageHeight(v1x, v1z) + 3.2, v1z],
      target: [bridgeX + 1.5, pagY * 0.48, -28],
    },
    {
      name: 'Torii Shrine Path',
      pos: [v2x, getVillageHeight(v2x, v2z) + 2.3, v2z],
      target: [pagX, pagY + 6.5, pagZ],
    },
    {
      name: 'Pagoda & Sakura Hill',
      pos: [v3x, getVillageHeight(v3x, v3z) + 6.5, v3z],
      target: [pagX + 6, pagY + 3.5, -26],
    },
    {
      name: 'Bamboo Grove',
      pos: [v4x, getVillageHeight(v4x, v4z) + 2.4, v4z],
      target: [bridgeX, WATER_Y + 5.5, -18],
    },
  ]

  // Elevated, wide, obstruction-free cinematic camera path sweeping smoothly above roofs & treetops
  const cinematicPath = [
    [v1x + 4, getVillageHeight(v1x + 4, 34) + 14.5, 34],
    [22, getVillageHeight(22, 6) + 14.5, 6],
    [16, getVillageHeight(16, -28) + 16.5, -28],
    [-12, getVillageHeight(-12, -52) + 17.5, -52],
    [-34, getVillageHeight(-34, -18) + 16.5, -18],
    [-20, getVillageHeight(-20, 22) + 15.0, 22],
  ]
  const cinematicLook = [
    [bridgeX, WATER_Y + 5, -16],
    [bridgeX, WATER_Y + 4, -22],
    [pagX, pagY + 7, pagZ],
    [pagX, pagY + 6, pagZ + 12],
    [bridgeX, WATER_Y + 4, -8],
    [bridgeX + 4, WATER_Y + 6, -24],
  ]

  // World-space crepuscular sunray anchors over the Torii path, river, pagoda & bamboo grove
  const beamAnchors = [
    { x: bridgeX, y: 12, z: bridgeZ, width: 18, length: 125, strength: 1.05 },
    { x: pathCenterX(-34), y: 16, z: -34, width: 17, length: 130, strength: 1.1 },
    { x: pagX, y: 24, z: pagZ + 6, width: 24, length: 150, strength: 1.15 },
    { x: -38, y: 14, z: 4, width: 16, length: 120, strength: 0.95 },
    { x: 26, y: 16, z: -18, width: 20, length: 135, strength: 0.95 },
    { x: -20, y: 18, z: -48, width: 22, length: 140, strength: 1.0 },
  ]

  function update(dt, camera) {
    nightLights.update(camera)
    if (camera) {
      naniteForest.update(camera, typeof innerHeight === 'number' ? innerHeight : 900)
    }
  }

  return {
    id: 'village',
    label: 'Village',
    subtitle: 'Japanese Shrine Valley & Sakura River',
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
    update,
  }
}
