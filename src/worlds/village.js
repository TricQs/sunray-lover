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
  lamps,
  warmth,
  skyHorizon,
  random,
  fbm2D,
} from '../config.js'
import { getTextures } from '../textures.js'

const WORLD_SIZE = 380

// Winding country lane X position along Z
function laneCenterX(z) {
  return Math.sin(z * 0.032) * 14
}
// Peaceful brook Z position along X
function brookCenterZ(x) {
  return -6 + Math.sin(x * 0.045) * 9
}

export function getVillageHeight(x, z) {
  const brookDist = Math.abs(z - brookCenterZ(x))
  const brookCut = -2.2 * (1 - T.MathUtils.smoothstep(brookDist, 3.2, 11.5))

  const r = Math.hypot(x, z)
  const outerHills = T.MathUtils.smoothstep(r, 42, 145) * 34
  const gentleRoll =
    fbm2D(x + 11, z - 7, 46, 3, 211) * 11 +
    fbm2D(x, z, 15, 2, 241) * 2.2

  // Gently terrace the village hillside north of the brook so cottages cascade upward
  const northTerrace = T.MathUtils.smoothstep(-z, 12, 85) * 14
  const laneDist = Math.abs(x - laneCenterX(z))
  const laneFlatten = 1 - T.MathUtils.smoothstep(laneDist, 2.5, 7.5)

  let h = 2.6 + brookCut + northTerrace + outerHills + gentleRoll * (0.45 + outerHills * 0.025)
  // Smooth road bed where lane crosses the brook bridge
  const bridgeBlend =
    (1 - T.MathUtils.smoothstep(Math.abs(x - laneCenterX(-6)), 2.5, 6)) *
    (1 - T.MathUtils.smoothstep(brookDist, 2.5, 8))
  h = T.MathUtils.lerp(h, Math.max(h, 2.4), laneFlatten * 0.35 + bridgeBlend * 0.9)
  return Math.max(-1.6, h)
}

export function buildVillageWorld(scene) {
  const root = new T.Group()
  const rand = random(5002)
  const tex = getTextures()

  // 1) Rolling countryside terrain with country lanes, wet brook banks, and grassy terraces
  const segs = 196
  const geo = new T.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, segs, segs).rotateX(
    -Math.PI / 2,
  )
  const pos = geo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getVillageHeight(pos.getX(i), pos.getZ(i)))
  }
  geo.computeVertexNormals()

  const landMat = new T.MeshStandardNodeMaterial()
  const grain = mx_noise_float(p.mul(0.45))
    .mul(0.45)
    .add(mx_noise_float(p.mul(2.4)).mul(0.25))
  const lushGrass = mix(color(0x315626), color(0x7c9342), grain.mul(0.55).add(0.48).clamp())
  const earth = mix(color(0x806a4d), color(0xab9472), grain.mul(0.45).add(0.5).clamp())
  const rock = mix(color(0x524f49), color(0x80796d), grain.mul(0.4).add(0.5).clamp())

  // Dirt/cobblestone country lane following laneCenterX(z)
  const laneX = p.z.mul(0.032).sin().mul(14)
  const laneMask = smoothstep(3.8, 1.9, p.x.sub(laneX).abs()).mul(
    smoothstep(105, 78, p.z.abs()),
  )
  let baseCol = mix(rock, lushGrass, smoothstep(0.62, 0.88, normalWorld.y))
  baseCol = mix(baseCol, earth, laneMask)

  // Glossy dark wet earth along the village brook
  const wetBrook = smoothstep(1.3, 0.25, p.y).mul(smoothstep(-0.3, 0.15, p.y))
  baseCol = mix(baseCol, baseCol.mul(0.45), wetBrook)

  landMat.colorNode = baseCol.mul(grain.mul(0.22).add(0.92))
  landMat.roughnessNode = mix(float(0.9), float(0.14), wetBrook)
  const terrainMesh = new T.Mesh(geo, landMat)
  terrainMesh.castShadow = terrainMesh.receiveShadow = true
  root.add(terrainMesh)

  // 2) Reflective village brook water
  const brookMat = new T.MeshBasicNodeMaterial({ transparent: true, opacity: 0.88 })
  const bf = mx_noise_vec3(vec3(p.xz.mul(0.45).add(vec2(clock.mul(0.45), 0)), clock.mul(0.25)))
  const bn = vec3(bf.x.mul(0.18), 1, bf.y.mul(0.18)).normalize()
  const bv = cameraPosition.sub(p).normalize()
  const bFres = bn.dot(bv).abs().clamp().oneMinus().pow(4).mul(0.75).add(0.1)
  const bSpec = bn.dot(bv.add(sun).normalize()).max(0).pow(80).mul(2.1)
  brookMat.colorNode = mix(
    color(0x285b52).mul(mix(0.85, 0.15, night)),
    skyHorizon,
    bFres,
  ).add(warmth.mul(bSpec).mul(daylight))
  const brookMesh = new T.Mesh(
    new T.PlaneGeometry(WORLD_SIZE * 0.9, WORLD_SIZE * 0.9).rotateX(-Math.PI / 2),
    brookMat,
  )
  brookMesh.position.y = 0.52
  root.add(brookMesh)

  // 3) Arched stone bridge where the village lane crosses the brook
  const bridgeMat = new T.MeshStandardNodeMaterial({ map: tex.cobble, roughness: 0.88 })
  const bx = laneCenterX(-6)
  const bridge = new T.Mesh(new T.BoxGeometry(5.2, 0.7, 13.5), bridgeMat)
  bridge.position.set(bx, 2.35, -6)
  bridge.castShadow = bridge.receiveShadow = true
  root.add(bridge)
  for (const s of [-2.4, 2.4]) {
    const parapet = new T.Mesh(new T.BoxGeometry(0.42, 0.95, 13.5), bridgeMat)
    parapet.position.set(bx + s, 3.05, -6)
    parapet.castShadow = parapet.receiveShadow = true
    root.add(parapet)
  }

  // 4) Rustic Cottages & Farmhouses with pitched terracotta roofs & glowing warm windows
  const wallMat = new T.MeshStandardNodeMaterial({ map: tex.villageWall, roughness: 0.84 })
  const roofMat = new T.MeshStandardNodeMaterial({ map: tex.roof, roughness: 0.76 })
  const stoneMat = new T.MeshStandardNodeMaterial({ color: 0x6f685e, roughness: 0.92 })
  const winGlowMat = new T.MeshBasicNodeMaterial()
  winGlowMat.colorNode = mix(color(0x2b3640), color(0xffbb66).mul(2.8), lamps)

  const cottageSpots = [
    [-16, 26, 0.25, 1.05],
    [13, 22, -0.3, 1.15],
    [-22, 12, 0.4, 1.0],
    [18, 8, -0.2, 1.2],
    [-14, -22, 0.15, 1.1],
    [12, -20, -0.35, 1.05],
    [-28, -28, 0.5, 1.25],
    [24, -26, -0.4, 1.1],
    [-8, -36, 0.1, 1.0],
    [14, -38, -0.25, 1.2],
    [-24, -46, 0.3, 1.15],
    [4, -50, -0.1, 1.05],
    [28, -42, -0.45, 1.15],
    [-38, -14, 0.6, 1.1],
    [34, -10, -0.5, 1.0],
    [-19, 40, 0.2, 1.0],
    [17, 36, -0.22, 1.1],
    [-34, 24, 0.5, 0.95],
    [32, 24, -0.45, 1.05],
    [-14, -62, 0.2, 1.1],
    [16, -58, -0.3, 1.15],
    [-34, -60, 0.4, 1.0],
  ]

  for (const [cx, cz, ry, sc] of cottageSpots) {
    const cy = getVillageHeight(cx, cz)
    const g = new T.Group()
    g.position.set(cx, cy - 0.35, cz)
    g.rotation.y = ry
    g.scale.setScalar(sc)

    const w = 6.2,
      h = 4.2,
      d = 5.0
    const body = new T.Mesh(new T.BoxGeometry(w, h, d), wallMat)
    body.position.y = h / 2
    body.castShadow = body.receiveShadow = true
    g.add(body)

    // Classic symmetric A-frame pitched gable roof with overhanging eaves
    const halfD = d * 0.5 + 0.55
    const ridgeH = 2.45
    const gableShape = new T.Shape()
    gableShape.moveTo(-halfD, 0)
    gableShape.lineTo(halfD, 0)
    gableShape.lineTo(0, ridgeH)
    gableShape.closePath()
    const roofGeo = new T.ExtrudeGeometry(gableShape, {
      depth: w + 0.8,
      bevelEnabled: false,
    })
    roofGeo.rotateY(Math.PI / 2)
    roofGeo.translate(-(w + 0.8) / 2, h - 0.05, 0)
    const roof = new T.Mesh(roofGeo, roofMat)
    roof.castShadow = roof.receiveShadow = true
    g.add(roof)

    // Stone chimney
    const chimney = new T.Mesh(new T.BoxGeometry(0.85, 2.6, 0.85), stoneMat)
    chimney.position.set(w * 0.26, h + 1.75, -d * 0.16)
    chimney.castShadow = true
    g.add(chimney)

    // Glowing windows front & back
    for (const wz of [d / 2 + 0.04, -d / 2 - 0.04]) {
      for (const wx of [-1.5, 1.5]) {
        const win = new T.Mesh(new T.PlaneGeometry(0.95, 1.1), winGlowMat)
        win.position.set(wx, 2.25, wz)
        if (wz < 0) win.rotation.y = Math.PI
        g.add(win)
      }
    }
    root.add(g)
  }

  // 5) Iconic Hilltop Bell Tower / Village Chapel (epic sunray silhouette!)
  const towerX = -2
  const towerZ = -44
  const towerY = getVillageHeight(towerX, towerZ)
  const towerGroup = new T.Group()
  towerGroup.position.set(towerX, towerY - 0.4, towerZ)
  const towerBase = new T.Mesh(new T.BoxGeometry(5.2, 14.5, 5.2), stoneMat)
  towerBase.position.y = 7.25
  towerBase.castShadow = towerBase.receiveShadow = true
  const spire = new T.Mesh(new T.ConeGeometry(4.0, 6.2, 4).rotateY(Math.PI / 4), roofMat)
  spire.position.y = 17.5
  spire.castShadow = true
  const belfry = new T.Mesh(new T.BoxGeometry(2.2, 2.5, 5.35), winGlowMat)
  belfry.position.y = 12.2
  towerGroup.add(towerBase, spire, belfry)
  root.add(towerGroup)

  // 6) Animated Wooden Windmill on the eastern hill (rotating blades slice moving god rays!)
  const millX = 36
  const millZ = -32
  const millY = getVillageHeight(millX, millZ)
  const millGroup = new T.Group()
  millGroup.position.set(millX, millY - 0.4, millZ)
  millGroup.rotation.y = -0.55
  const millBody = new T.Mesh(new T.CylinderGeometry(2.0, 3.1, 11.5, 8), wallMat)
  millBody.position.y = 5.75
  millBody.castShadow = millBody.receiveShadow = true
  const millCap = new T.Mesh(new T.ConeGeometry(2.5, 3.1, 8), roofMat)
  millCap.position.y = 13.0
  millCap.castShadow = true
  const hub = new T.Group()
  hub.position.set(0, 10.6, 2.25)
  const timberMat = new T.MeshStandardNodeMaterial({ color: 0x4f3926, roughness: 0.85 })
  const sailMat = new T.MeshStandardNodeMaterial({ color: 0xefe3ca, roughness: 0.9, side: T.DoubleSide })
  for (let b = 0; b < 4; b++) {
    const arm = new T.Group()
    arm.rotation.z = (b * Math.PI) / 2
    const spar = new T.Mesh(new T.BoxGeometry(0.24, 7.6, 0.18), timberMat)
    spar.position.y = 3.8
    spar.castShadow = true
    const cloth = new T.Mesh(new T.BoxGeometry(1.55, 5.6, 0.06), sailMat)
    cloth.position.set(0.82, 4.4, 0.04)
    cloth.castShadow = true
    arm.add(spar, cloth)
    hub.add(arm)
  }
  millGroup.add(millBody, millCap, hub)
  root.add(millGroup)

  // 7) Lush Village Oak, Cypress & Hillside Forest Groves (casting dappled sunrays!)
  const trunkMat = new T.MeshStandardNodeMaterial({ color: 0x473525, roughness: 0.92 })
  const oakMat = new T.MeshStandardNodeMaterial({ roughness: 0.86 })
  oakMat.colorNode = mix(
    color(0x284b20),
    color(0x5c7c32),
    mx_noise_float(p.mul(0.7)).mul(0.4).add(0.55).clamp(),
  )
  const treeCount = 460
  const trunks = new T.InstancedMesh(
    new T.CylinderGeometry(0.18, 0.34, 4.2, 6).translate(0, 2.1, 0),
    trunkMat,
    treeCount,
  )
  const crownsA = new T.InstancedMesh(
    new T.DodecahedronGeometry(2.6, 1).translate(0, 5.5, 0),
    oakMat,
    treeCount,
  )
  const crownsB = new T.InstancedMesh(
    new T.DodecahedronGeometry(1.9, 1).translate(1.1, 6.7, 0.6),
    oakMat,
    treeCount,
  )
  for (const m of [trunks, crownsA, crownsB]) {
    m.castShadow = m.receiveShadow = true
    root.add(m)
  }

  const obj = new T.Object3D()
  let tn = 0
  for (let i = 0; i < 2000 && tn < treeCount; i++) {
    const x = (rand() - 0.5) * 280
    const z = (rand() - 0.5) * 280
    const y = getVillageHeight(x, z)
    if (y < 1.4) continue
    if (Math.abs(x - laneCenterX(z)) < 5.5 && Math.abs(z) < 88) continue
    if (cottageSpots.some(([cx, cz]) => Math.hypot(x - cx, z - cz) < 8.5)) continue
    if (Math.hypot(x - towerX, z - towerZ) < 9 || Math.hypot(x - millX, z - millZ) < 10) continue

    const s = 0.72 + rand() * 0.9
    obj.position.set(x, y - 0.2, z)
    obj.rotation.set(0, rand() * Math.PI * 2, 0)
    // Mix tall cypress-like silhouettes and broad oak trees
    const cypress = rand() < 0.28
    obj.scale.set(
      s * (cypress ? 0.45 : 1.05),
      s * (cypress ? 1.55 : 0.95 + rand() * 0.35),
      s * (cypress ? 0.45 : 1.05),
    )
    obj.updateMatrix()
    trunks.setMatrixAt(tn, obj.matrix)
    crownsA.setMatrixAt(tn, obj.matrix)
    crownsB.setMatrixAt(tn, obj.matrix)
    tn++
  }
  for (const m of [trunks, crownsA, crownsB]) {
    m.count = tn
    m.instanceMatrix.needsUpdate = true
  }

  const vistas = [
    {
      name: 'Hilltop Village',
      pos: [14, getVillageHeight(14, 52) + 6.5, 52],
      target: [-4, 11, -36],
    },
    {
      name: 'Cottage Lane',
      pos: [laneCenterX(24) + 1.5, getVillageHeight(laneCenterX(24), 24) + 2.2, 24],
      target: [laneCenterX(-26), 9, -26],
    },
    {
      name: 'Stone Bridge',
      pos: [bx + 11, getVillageHeight(bx + 11, 2) + 2.4, 2],
      target: [-10, 8, -32],
    },
    {
      name: 'Windmill Ridge',
      pos: [-28, getVillageHeight(-28, -8) + 6, -8],
      target: [28, 12, -32],
    },
  ]

  const cinematicPath = [
    [16, getVillageHeight(16, 54) + 8, 54],
    [-4, getVillageHeight(-4, 18) + 6, 18],
    [16, getVillageHeight(16, -12) + 9, -12],
    [26, getVillageHeight(26, -54) + 14, -54],
    [-26, getVillageHeight(-26, -42) + 13, -42],
    [-24, getVillageHeight(-24, 18) + 10, 18],
  ]
  const cinematicLook = [
    [-4, 10, -34],
    [-6, 10, -38],
    [32, 12, -32],
    [-4, 10, -24],
    [10, 9, -18],
    [4, 8, -22],
  ]

  const beamAnchors = [
    { x: -12, y: 18, z: -38, width: 22, length: 140, strength: 1.05 },
    { x: 24, y: 20, z: -28, width: 24, length: 145, strength: 1.0 },
    { x: -4, y: 12, z: -6, width: 18, length: 120, strength: 0.9 },
    { x: -34, y: 18, z: -16, width: 22, length: 135, strength: 0.95 },
    { x: 12, y: 15, z: 18, width: 18, length: 115, strength: 0.82 },
    { x: -24, y: 24, z: -68, width: 28, length: 160, strength: 1.0 },
  ]

  return {
    id: 'village',
    label: 'Village',
    subtitle: 'Hillside Cottages, Mill & Brook',
    root,
    getHeight: getVillageHeight,
    spawn: [laneCenterX(36), getVillageHeight(laneCenterX(36), 36) + 1.8, 36],
    spawnYaw: 0.08,
    vistas,
    cinematicPath,
    cinematicLook,
    beamAnchors,
    update(dt) {
      hub.rotation.z -= dt * 0.55
    },
  }
}
