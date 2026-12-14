import * as T from 'three/webgpu'
import {
  positionWorld as p,
  normalWorld,
  vec3,
  float,
  color,
  mix,
  smoothstep,
  mx_noise_float,
} from 'three/tsl'
import {
  clock,
  sun,
  daylight,
  lamps,
  random,
  fbm2D,
  ridged2D,
} from '../config.js'
import { getTextures } from '../textures.js'
import { createNaniteForest } from '../nanite.js'
import { createReflectiveWater } from '../water.js'
import { createLightPool } from '../nightlights.js'
import { createMountainAurora } from '../aurora.js'
import { boxCollider, circleCollider } from '../collision.js'

const WORLD_SIZE = 440
const WATER_Y = 0.25

export function getMountainHeight(x, z) {
  // Winding glacial river channel running roughly N-S through the valley
  const riverX = Math.sin(z * 0.022) * 16 + Math.cos(z * 0.011) * 7
  const distRiver = Math.abs(x - riverX)
  const valleyWall = T.MathUtils.smoothstep(distRiver, 9, 86)
  const farBowl = T.MathUtils.smoothstep(Math.hypot(x * 0.85, z + 35), 75, 195)

  // Multi-octave ridged alpine peaks
  const peaks = ridged2D(x + 17, z - 23, 62, 4, 19) * 86
  const detail = fbm2D(x, z, 22, 4, 53) * 9.5
  const micro = fbm2D(x, z, 6.5, 2, 89) * 1.4

  // Two sunlit V-notches/passes on the northwest & northeast ridges
  const westPass =
    Math.exp(-(((z + 55) / 26) ** 2)) * Math.exp(-(((x + 74) / 38) ** 2))
  const eastPass =
    Math.exp(-(((z + 42) / 28) ** 2)) * Math.exp(-(((x - 78) / 40) ** 2))
  const passCut = (westPass * 0.56 + eastPass * 0.52) * 52

  // Riverbed cut below waterline
  const riverBed = -2.4 * (1 - T.MathUtils.smoothstep(distRiver, 3.5, 13))

  const base =
    riverBed +
    (valleyWall * 0.88 + farBowl * 0.55) * peaks +
    valleyWall * 14 +
    detail * (0.28 + valleyWall * 0.85) +
    micro -
    passCut

  return Math.max(-2.6, base)
}

export function buildMountainWorld() {
  const root = new T.Group()
  const rand = random(4001)
  const tex = getTextures()
  const colliders = []

  // 1) High-detail procedural alpine terrain mesh with rock/meadow/snow/wet-shore shader + normal relief
  const segs = 216
  const geo = new T.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segs, segs).rotateX(
    -Math.PI / 2,
  )
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getMountainHeight(pos.getX(i), pos.getZ(i)))
  }
  geo.computeVertexNormals()

  const terrainMat = new T.MeshStandardNodeMaterial({
    normalMap: tex.granite.normal,
    normalScale: new T.Vector2(0.75, 0.75),
  })
  const strata = mx_noise_float(vec3(p.x.mul(0.06), p.y.mul(0.32), p.z.mul(0.06)))
  const micro = mx_noise_float(p.mul(0.55))
    .mul(0.45)
    .add(mx_noise_float(p.mul(2.8)).mul(0.22))
  const slopeUp = normalWorld.y

  const darkRock = mix(color(0x3a3e42), color(0x6e6a62), strata.mul(0.5).add(0.5).clamp())
  const granite = mix(darkRock, color(0x888175), smoothstep(0.1, 0.7, micro))
  const meadow = mix(color(0x2c4b23), color(0x687e39), micro.mul(0.55).add(0.48).clamp())
  const alpineTundra = mix(meadow, color(0x6e6742), smoothstep(18, 36, p.y))
  const grassMask = smoothstep(0.58, 0.86, slopeUp).mul(smoothstep(38, 18, p.y))
  let albedo = mix(granite, alpineTundra, grassMask)

  // Crisp alpine snowcaps on high peaks & gentler upper ridges
  const snowLine = float(37).add(strata.mul(9)).add(micro.mul(3))
  const snowMask = smoothstep(snowLine, snowLine.add(11), p.y).mul(
    smoothstep(0.44, 0.78, slopeUp),
  )
  albedo = mix(albedo, color(0xf0f4f8), snowMask)

  // Glossy wet dark riverbank right beside the glacial stream
  const wetBank = smoothstep(1.35, 0.15, p.y).mul(smoothstep(-0.4, 0.1, p.y))
  albedo = mix(albedo, albedo.mul(0.44), wetBank)

  terrainMat.colorNode = albedo.mul(micro.mul(0.24).add(0.92))
  terrainMat.roughnessNode = mix(
    mix(float(0.92), float(0.68), snowMask),
    float(0.14),
    wetBank,
  )

  const terrainMesh = new T.Mesh(geo, terrainMat)
  terrainMesh.castShadow = true
  terrainMesh.receiveShadow = true
  root.add(terrainMesh)

  // 2) Island-WebGPU Style Reflective Glacial River (real planar reflection of snow peaks & pines!)
  createReflectiveWater(root, {
    geometry: new T.PlaneGeometry(WORLD_SIZE * 0.94, WORLD_SIZE * 0.94).rotateX(
      -Math.PI / 2,
    ),
    y: WATER_Y,
    flowDir: [0.12, 0.99],
    flowSpeed: 0.72,
    deepColor: 0x0f3d47,
    shallowColor: 0x2f7d84,
    waveStrength: 0.7,
    reflectStrength: 0.82,
    glitterStrength: 1.05,
    depthFunc: getMountainHeight,
    worldSize: WORLD_SIZE,
    foamStrength: 0.38,
  })

  // 3) Nanite-Style Virtualized Multi-LOD Alpine Forest (Spruce, Sugi & Kuromatsu!)
  const deckX = 10
  const deckZ = 56
  const deckY = getMountainHeight(deckX, deckZ) + 1.25
  const vistaKeepClear = [
    [deckX, deckZ, 9.5],
    [-26, 22, 6.5],
    [14, 12, 6.5],
    [68, 48, 8.5],
  ]

  const treeInstances = []
  for (let attempt = 0; attempt < 2600 && treeInstances.length < 620; attempt++) {
    const x = (rand() - 0.5) * 310
    const z = (rand() - 0.5) * 310
    const y = getMountainHeight(x, z)
    if (y < 1.35 || y > 34) continue
    if (vistaKeepClear.some(([vx, vz, r]) => Math.hypot(x - vx, z - vz) < r)) continue
    const sx = Math.abs(getMountainHeight(x + 1.5, z) - y)
    const sz = Math.abs(getMountainHeight(x, z + 1.5) - y)
    if (Math.hypot(sx, sz) > 1.05) continue

    const roll = rand()
    const species = roll < 0.62 ? 'spruce' : roll < 0.88 ? 'sugi' : 'kuromatsu'
    treeInstances.push({
      species,
      x,
      y: y - 0.25,
      z,
      scale: 0.74 + rand() * 0.72,
      stretch: 0.92 + rand() * 0.26,
      rotY: rand() * Math.PI * 2,
      tiltX: (rand() - 0.5) * 0.06,
      tiltZ: (rand() - 0.5) * 0.06,
    })
  }
  const naniteForest = createNaniteForest({
    parent: root,
    instances: treeInstances,
    variants: 3,
    seed: 4001,
    clockNode: clock,
    sunNode: sun,
    daylightNode: daylight,
    lodPixels: [165, 64, 20],
    shadowProxyRange: 130,
    cellSize: 38,
  })
  colliders.push(...naniteForest.colliders)

  // 4) Textured Granite Boulders with Walk Colliders
  const rockMat = new T.MeshStandardNodeMaterial({
    map: tex.granite.map,
    normalMap: tex.granite.normal,
    color: 0x807d76,
    roughness: 0.88,
  })
  const rocks = new T.InstancedMesh(new T.DodecahedronGeometry(1, 1), rockMat, 220)
  rocks.castShadow = rocks.receiveShadow = true
  const obj = new T.Object3D()
  let rn = 0
  for (let i = 0; i < 600 && rn < 220; i++) {
    const x = (rand() - 0.5) * 280
    const z = (rand() - 0.5) * 280
    if (vistaKeepClear.some(([vx, vz, r]) => Math.hypot(x - vx, z - vz) < r)) continue
    const y = getMountainHeight(x, z)
    if (y < 0.2 || y > 48) continue
    const sx = 0.8 + rand() * 2.2
    const sy = 0.5 + rand() * 1.4
    const sz = 0.8 + rand() * 2.0
    obj.position.set(x, y + 0.1, z)
    obj.rotation.set(rand() * 3, rand() * 6, rand() * 3)
    obj.scale.set(sx, sy, sz)
    obj.updateMatrix()
    rocks.setMatrixAt(rn++, obj.matrix)
    colliders.push(circleCollider(x, z, Math.max(sx, sz) * 0.85, y - 0.5, y + sy + 1.2))
  }
  rocks.count = rn
  rocks.instanceMatrix.needsUpdate = true
  root.add(rocks)

  // 5) Textured Cedar Overlook Platform near Vista 1
  const woodMat = new T.MeshStandardNodeMaterial({
    map: tex.hardwood.map,
    normalMap: tex.hardwood.normal,
    roughness: 0.8,
  })
  const deck = new T.Mesh(new T.BoxGeometry(6.8, 0.28, 5.2), woodMat)
  deck.position.set(deckX, deckY, deckZ)
  deck.castShadow = deck.receiveShadow = true
  root.add(deck)
  for (const px of [-3.1, 3.1]) {
    for (const pz of [-2.3, 2.3]) {
      const post = new T.Mesh(new T.CylinderGeometry(0.12, 0.14, 3.8, 7), woodMat)
      post.position.set(deckX + px, deckY - 1.1, deckZ + pz)
      post.castShadow = true
      root.add(post)
    }
  }
  const rail = new T.Mesh(new T.BoxGeometry(6.6, 0.12, 0.12), woodMat)
  rail.position.set(deckX, deckY + 1.05, deckZ - 2.5)
  rail.castShadow = true
  root.add(rail)
  colliders.push(boxCollider(deckX, deckZ - 2.5, 6.8, 0.4, deckY, deckY + 2))

  // Warm Wooden Alpine Trail Lanterns on Overlook Deck & River Trailhead (glow warmly at night!)
  const lanternGlowMat = new T.MeshStandardNodeMaterial({ roughness: 0.35 })
  lanternGlowMat.colorNode = color(0xfff0d4)
  lanternGlowMat.emissiveNode = color(0xffaa4c).mul(lamps.mul(3.4).add(0.22))
  const lanternCapMat = new T.MeshStandardNodeMaterial({ color: 0x26292e, roughness: 0.5 })
  const mtnLampSources = []
  const deckLanternCoords = [
    [deckX - 3.1, deckY + 1.15, deckZ - 2.45, true],
    [deckX + 3.1, deckY + 1.15, deckZ - 2.45, true],
    [14, Math.max(WATER_Y + 0.5, getMountainHeight(14, 15)) + 1.4, 15, false],
    [-23, getMountainHeight(-23, 24) + 1.4, 24, false],
  ]
  for (const [lx, ly, lz, pinned] of deckLanternCoords) {
    if (!pinned) {
      const post = new T.Mesh(new T.CylinderGeometry(0.08, 0.1, 1.5, 6), woodMat)
      post.position.set(lx, ly - 0.72, lz)
      post.castShadow = true
      root.add(post)
    }
    const glass = new T.Mesh(new T.BoxGeometry(0.24, 0.3, 0.24), lanternGlowMat)
    glass.position.set(lx, ly + 0.18, lz)
    const cap = new T.Mesh(new T.ConeGeometry(0.26, 0.18, 4).rotateY(Math.PI / 4), lanternCapMat)
    cap.position.set(lx, ly + 0.4, lz)
    root.add(glass, cap)
    mtnLampSources.push({ x: lx, y: ly + 0.35, z: lz, intensity: 22, distance: 26, pinned })
  }
  const nightLights = createLightPool(root, {
    sources: mtnLampSources,
    count: 4,
    color: 0xffb45c,
    maxIntensity: 22,
    distance: 26,
    decay: 1.52,
  })

  // 5b) Realistic Multi-Curtain Northern Lights (Aurora Borealis) glowing over the snowy peaks at night!
  const aurora = createMountainAurora(root)

  // 6) Audited Non-Clipping Curated Vistas & Safe High-Clearance Cinematic Spline
  const vistas = [
    {
      name: 'Valley Overlook',
      pos: [deckX, deckY + 2.05, deckZ + 0.6],
      target: [-18, 16, -45],
    },
    {
      name: 'Pine Cathedral',
      pos: [-26, getMountainHeight(-26, 22) + 3.2, 22],
      target: [-54, 17, -34],
    },
    {
      name: 'Glacial River',
      pos: [14, Math.max(WATER_Y + 2.5, getMountainHeight(14, 12) + 2.6), 12],
      target: [-28, 20, -68],
    },
    {
      name: 'Summit Panorama',
      pos: [68, getMountainHeight(68, 48) + 9.5, 48],
      target: [-40, 18, -50],
    },
  ]

  const safePt = (x, z, air) => [x, Math.max(WATER_Y + air, getMountainHeight(x, z) + air), z]
  const cinematicPath = [
    safePt(12, 62, 11),
    safePt(-18, 26, 13),
    safePt(-4, -22, 12),
    safePt(20, -50, 18),
    safePt(48, -8, 22),
    safePt(40, 44, 16),
  ]
  const cinematicLook = [
    [-24, 18, -55],
    [-46, 17, -45],
    [-22, 22, -82],
    [-12, 14, 12],
    [-36, 22, -38],
    [-18, 15, -36],
  ]

  const beamAnchors = [
    { x: -46, y: 26, z: -48, width: 28, length: 165, strength: 1.15 },
    { x: -16, y: 20, z: -72, width: 32, length: 175, strength: 1.1 },
    { x: 38, y: 28, z: -42, width: 26, length: 155, strength: 0.95 },
    { x: -24, y: 14, z: -8, width: 20, length: 125, strength: 0.85 },
    { x: 6, y: 16, z: -26, width: 22, length: 135, strength: 0.9 },
    { x: -68, y: 36, z: -18, width: 30, length: 170, strength: 1.0 },
    { x: 58, y: 38, z: -84, width: 34, length: 185, strength: 1.05 },
  ]

  function update(dt, camera) {
    nightLights.update(camera)
    aurora.update()
    if (camera) {
      naniteForest.update(camera, typeof innerHeight === 'number' ? innerHeight : 900)
    }
  }

  return {
    id: 'mountain',
    label: 'Mountain',
    subtitle: 'Alpine Valley & Snow Peaks',
    root,
    getHeight: getMountainHeight,
    colliders,
    spawn: [deckX, deckY + 1.85, deckZ + 0.6],
    spawnYaw: 0.25,
    vistas,
    cinematicPath,
    cinematicLook,
    beamAnchors,
    naniteForest,
    aurora,
    update,
  }
}
