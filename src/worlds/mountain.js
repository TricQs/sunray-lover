import * as T from 'three/webgpu'
import {
  positionWorld as p,
  normalWorld,
  cameraPosition,
  vec2,
  vec3,
  float,
  color,
  mix,
  smoothstep,
  mx_noise_float,
  mx_noise_vec3,
} from 'three/tsl'
import {
  clock,
  sun,
  daylight,
  night,
  warmth,
  skyHorizon,
  random,
  fbm2D,
  ridged2D,
} from '../config.js'

const WORLD_SIZE = 440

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

  // Carve two dramatic sunlit V-notches/passes on the northwest & northeast ridges
  // so low-angle dawn and sunset god rays slice across the valley!
  const westPass = Math.exp(-(((z + 55) / 26) ** 2)) * Math.exp(-(((x + 74) / 38) ** 2))
  const eastPass = Math.exp(-(((z + 42) / 28) ** 2)) * Math.exp(-(((x - 78) / 40) ** 2))
  const passCut = (westPass * 0.56 + eastPass * 0.52) * 52

  // Riverbed cut below waterline (y = 0.2)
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

function makePineInstanced(scene, root, rand) {
  const trunkMat = new T.MeshStandardNodeMaterial({ color: 0x3b2c20, roughness: 0.92 })
  const leafMat = new T.MeshStandardNodeMaterial({ roughness: 0.84 })
  const leafNoise = mx_noise_float(p.mul(0.8)).mul(0.32).add(0.84)
  leafMat.colorNode = mix(color(0x1b3421), color(0x3a5d32), leafNoise.clamp(0, 1))

  const count = 640
  const trunks = new T.InstancedMesh(
    new T.CylinderGeometry(0.14, 0.28, 3.2, 6).translate(0, 1.6, 0),
    trunkMat,
    count,
  )
  const tier1 = new T.InstancedMesh(
    new T.ConeGeometry(2.1, 4.8, 7).translate(0, 4.1, 0),
    leafMat,
    count,
  )
  const tier2 = new T.InstancedMesh(
    new T.ConeGeometry(1.65, 4.3, 7).translate(0, 6.4, 0),
    leafMat,
    count,
  )
  const tier3 = new T.InstancedMesh(
    new T.ConeGeometry(1.05, 3.4, 7).translate(0, 8.6, 0),
    leafMat,
    count,
  )

  for (const m of [trunks, tier1, tier2, tier3]) {
    m.castShadow = true
    m.receiveShadow = true
    root.add(m)
  }

  const obj = new T.Object3D()
  let n = 0
  for (let attempt = 0; attempt < 2600 && n < count; attempt++) {
    const x = (rand() - 0.5) * 320
    const z = (rand() - 0.5) * 320
    const y = getMountainHeight(x, z)
    if (y < 1.3 || y > 34) continue
    // Keep the wooden overlook deck clear
    if (Math.hypot(x - 10, z - 56) < 8) continue
    // Check slope so trees don't grow on vertical cliffs
    const sx = Math.abs(getMountainHeight(x + 1.5, z) - y)
    const sz = Math.abs(getMountainHeight(x, z + 1.5) - y)
    if (Math.hypot(sx, sz) > 1.05) continue

    const s = 0.72 + rand() * 0.95
    obj.position.set(x, y - 0.25, z)
    obj.rotation.set((rand() - 0.5) * 0.08, rand() * Math.PI * 2, (rand() - 0.5) * 0.08)
    obj.scale.set(s * (0.88 + rand() * 0.24), s * (0.9 + rand() * 0.38), s * (0.88 + rand() * 0.24))
    obj.updateMatrix()
    trunks.setMatrixAt(n, obj.matrix)
    tier1.setMatrixAt(n, obj.matrix)
    tier2.setMatrixAt(n, obj.matrix)
    tier3.setMatrixAt(n, obj.matrix)
    n++
  }
  for (const m of [trunks, tier1, tier2, tier3]) {
    m.count = n
    m.instanceMatrix.needsUpdate = true
  }
}

export function buildMountainWorld(scene) {
  const root = new T.Group()
  const rand = random(4001)

  // 1) High-detail procedural alpine terrain mesh with realistic rock/meadow/snow/wet-shore TSL shader
  const segs = 216
  const geo = new T.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segs, segs).rotateX(
    -Math.PI / 2,
  )
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getMountainHeight(pos.getX(i), pos.getZ(i)))
  }
  geo.computeVertexNormals()

  const terrainMat = new T.MeshStandardNodeMaterial()
  const strata = mx_noise_float(vec3(p.x.mul(0.06), p.y.mul(0.32), p.z.mul(0.06)))
  const micro = mx_noise_float(p.mul(0.55))
    .mul(0.45)
    .add(mx_noise_float(p.mul(2.8)).mul(0.22))
  const slopeUp = normalWorld.y

  const darkRock = mix(color(0x3a3e42), color(0x6e6a62), strata.mul(0.5).add(0.5).clamp())
  const granite = mix(darkRock, color(0x888175), smoothstep(0.1, 0.7, micro))
  const meadow = mix(color(0x2c4b23), color(0x6a7f3a), micro.mul(0.55).add(0.48).clamp())
  const alpineTundra = mix(meadow, color(0x6e6742), smoothstep(18, 36, p.y))
  const grassMask = smoothstep(0.58, 0.86, slopeUp).mul(smoothstep(38, 18, p.y))
  let albedo = mix(granite, alpineTundra, grassMask)

  // Crisp alpine snowcaps on high peaks & gentler upper ridges
  const snowLine = float(37).add(strata.mul(9)).add(micro.mul(3))
  const snowMask = smoothstep(snowLine, snowLine.add(11), p.y).mul(
    smoothstep(0.44, 0.78, slopeUp),
  )
  albedo = mix(albedo, color(0xf0f4f8), snowMask)

  // Glossy wet dark riverbank right beside the glacial stream (y = -0.3 .. +1.2)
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

  // 2) Shimmering turquoise glacial river water
  const waterMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    opacity: 0.9,
  })
  const wFlow = mx_noise_vec3(
    vec3(p.xz.mul(0.26).add(vec2(0, clock.mul(-0.55))), clock.mul(0.2)),
  )
  const wFine = mx_noise_vec3(
    vec3(p.xz.mul(0.95).add(vec2(0, clock.mul(-1.1))), clock.mul(0.35)),
  )
  const wNorm = vec3(
    wFlow.x.mul(0.16).add(wFine.x.mul(0.09)),
    1,
    wFlow.y.mul(0.16).add(wFine.y.mul(0.09)),
  ).normalize()
  const wView = cameraPosition.sub(p).normalize()
  const wNdv = wNorm.dot(wView).abs().clamp()
  const wFres = wNdv.oneMinus().pow(4.2).mul(0.78).add(0.08)
  const wHalf = wView.add(sun).normalize()
  const wSpec = wNorm.dot(wHalf).max(0).pow(95).mul(2.4)
  const riverBase = mix(color(0x164c56), color(0x2f7d84), wFlow.z.mul(0.5).add(0.5))
    .mul(warmth.mul(0.4).add(0.6))
    .mul(mix(0.85, 0.14, night))
  waterMat.colorNode = mix(riverBase, skyHorizon.mul(0.95), wFres).add(
    warmth.mul(wSpec).mul(daylight),
  )
  const riverMesh = new T.Mesh(
    new T.PlaneGeometry(WORLD_SIZE * 0.95, WORLD_SIZE * 0.95).rotateX(-Math.PI / 2),
    waterMat,
  )
  riverMesh.position.y = 0.25
  riverMesh.receiveShadow = true
  root.add(riverMesh)

  // 3) Alpine spruce forests & mossy granite boulders
  makePineInstanced(scene, root, rand)

  const rockMat = new T.MeshStandardNodeMaterial({ color: 0x62605b, roughness: 0.88 })
  const rocks = new T.InstancedMesh(new T.DodecahedronGeometry(1, 1), rockMat, 220)
  rocks.castShadow = rocks.receiveShadow = true
  const obj = new T.Object3D()
  let rn = 0
  for (let i = 0; i < 600 && rn < 220; i++) {
    const x = (rand() - 0.5) * 280
    const z = (rand() - 0.5) * 280
    const y = getMountainHeight(x, z)
    if (y < 0.2 || y > 48) continue
    obj.position.set(x, y + 0.1, z)
    obj.rotation.set(rand() * 3, rand() * 6, rand() * 3)
    obj.scale.set(0.8 + rand() * 2.4, 0.5 + rand() * 1.6, 0.8 + rand() * 2.2)
    obj.updateMatrix()
    rocks.setMatrixAt(rn++, obj.matrix)
  }
  rocks.count = rn
  rocks.instanceMatrix.needsUpdate = true
  root.add(rocks)

  // 4) Wooden scenic mountain overlook platform near Vista 1
  const woodMat = new T.MeshStandardNodeMaterial({ color: 0x6e4e34, roughness: 0.86 })
  const deckY = getMountainHeight(10, 56) + 1.2
  const deck = new T.Mesh(new T.BoxGeometry(6.8, 0.28, 5.2), woodMat)
  deck.position.set(10, deckY, 56)
  deck.castShadow = deck.receiveShadow = true
  root.add(deck)
  for (const px of [-3.1, 3.1]) {
    for (const pz of [-2.3, 2.3]) {
      const post = new T.Mesh(new T.CylinderGeometry(0.12, 0.14, 3.8, 7), woodMat)
      post.position.set(10 + px, deckY - 1.1, 56 + pz)
      post.castShadow = true
      root.add(post)
    }
  }
  const rail = new T.Mesh(new T.BoxGeometry(6.6, 0.12, 0.12), woodMat)
  rail.position.set(10, deckY + 1.05, 53.5)
  rail.castShadow = true
  root.add(rail)

  // Curated Vista Camera Presets (all framed for breathtaking sun rays!)
  const vistas = [
    {
      name: 'Valley Overlook',
      pos: [10, deckY + 2.0, 56.5],
      target: [-18, 16, -45],
    },
    {
      name: 'Pine Cathedral',
      pos: [-26, getMountainHeight(-26, 22) + 2.4, 22],
      target: [-54, 15, -34],
    },
    {
      name: 'Glacial River',
      pos: [14, getMountainHeight(14, 12) + 2.2, 12],
      target: [-32, 22, -68],
    },
    {
      name: 'Summit Panorama',
      pos: [68, getMountainHeight(68, 48) + 8, 48],
      target: [-40, 18, -50],
    },
  ]

  // Smooth closed cinematic spline sweeping across the alpine valley & passes
  const cinematicPath = [
    [12, deckY + 6, 62],
    [-22, 14, 26],
    [-8, 9, -20],
    [24, 18, -52],
    [54, 34, -8],
    [42, 24, 44],
  ]
  const cinematicLook = [
    [-24, 18, -55],
    [-46, 16, -45],
    [-26, 22, -82],
    [-12, 12, 12],
    [-38, 22, -38],
    [-18, 15, -36],
  ]

  // 3D World-Space Crepuscular Light Shaft anchors (visible from afar & all angles in World-Wide mode!)
  const beamAnchors = [
    { x: -46, y: 26, z: -48, width: 28, length: 165, strength: 1.15 },
    { x: -16, y: 20, z: -72, width: 32, length: 175, strength: 1.1 },
    { x: 38, y: 28, z: -42, width: 26, length: 155, strength: 0.95 },
    { x: -24, y: 14, z: -8, width: 20, length: 125, strength: 0.85 },
    { x: 6, y: 16, z: -26, width: 22, length: 135, strength: 0.9 },
    { x: -68, y: 36, z: -18, width: 30, length: 170, strength: 1.0 },
    { x: 58, y: 38, z: -84, width: 34, length: 185, strength: 1.05 },
  ]

  return {
    id: 'mountain',
    label: 'Mountain',
    subtitle: 'Alpine Valley & Snow Peaks',
    root,
    getHeight: getMountainHeight,
    spawn: [10, deckY + 1.85, 56],
    spawnYaw: 0.25,
    vistas,
    cinematicPath,
    cinematicLook,
    beamAnchors,
    update() {},
  }
}
