import * as T from 'three/webgpu'
import { color, mix, texture } from 'three/tsl'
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

const WORLD_SIZE = 420
const POND_Y = 0.08

export function getCityHeight(x, z) {
  const d = Math.hypot(x, z)
  const outer = T.MathUtils.smoothstep(d, 118, 200)
  if (outer <= 0) {
    const pond = Math.hypot(x / 18, z / 15)
    if (pond < 1) return -1.1 * (1 - pond * pond)
    return 0
  }
  return outer * (22 + fbm2D(x, z, 38, 3, 709) * 18)
}

export function buildCityWorld() {
  const root = new T.Group()
  const rand = random(6003)
  const tex = getTextures()
  const colliders = []

  // 1) Textured Urban Ground & Distant Foothills
  const groundGeo = new T.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 128, 128).rotateX(
    -Math.PI / 2,
  )
  const pos = groundGeo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getCityHeight(pos.getX(i), pos.getZ(i)))
  }
  groundGeo.computeVertexNormals()

  const groundMat = new T.MeshStandardNodeMaterial({
    map: tex.concrete.map,
    normalMap: tex.concrete.normal,
    color: 0x5c6166,
    roughness: 0.9,
  })
  const groundMesh = new T.Mesh(groundGeo, groundMat)
  groundMesh.receiveShadow = true
  root.add(groundMesh)

  // 2) Textured Asphalt Boulevards with Normal Relief
  const roadMat = new T.MeshStandardNodeMaterial({
    map: tex.asphalt.map,
    normalMap: tex.asphalt.normal,
    roughness: 0.68,
    metalness: 0.06,
  })
  const aveZ = new T.Mesh(new T.PlaneGeometry(16, 230).rotateX(-Math.PI / 2), roadMat)
  aveZ.position.set(0, 0.04, 0)
  aveZ.receiveShadow = true
  root.add(aveZ)

  for (const rz of [-68, -28, 28, 68]) {
    const cross = new T.Mesh(new T.PlaneGeometry(230, 13).rotateX(-Math.PI / 2), roadMat)
    cross.position.set(0, 0.035, rz)
    cross.receiveShadow = true
    root.add(cross)
  }

  // Central Park Lawn + Island-WebGPU Style Reflective Pond (mirrors skyscrapers & night lights!)
  const parkLawn = new T.Mesh(
    new T.PlaneGeometry(48, 42).rotateX(-Math.PI / 2),
    new T.MeshStandardNodeMaterial({
      color: 0x3b5d31,
      roughness: 0.92,
    }),
  )
  parkLawn.position.set(0, 0.05, 0)
  parkLawn.receiveShadow = true
  root.add(parkLawn)

  // Stone coping ring around Central Park Pond
  const pondGeo = new T.CircleGeometry(15.5, 42).rotateX(-Math.PI / 2)
  pondGeo.scale(1.12, 1, 0.92)
  createReflectiveWater(root, {
    geometry: pondGeo,
    y: POND_Y,
    flowDir: [0.65, 0.76],
    flowSpeed: 0.25,
    deepColor: 0x142c38,
    shallowColor: 0x2d5b68,
    waveStrength: 0.42,
    reflectStrength: 0.92,
    glitterStrength: 1.0,
    depthFunc: getCityHeight,
    worldSize: WORLD_SIZE,
    foamStrength: 0.14,
    lanternPoints: [
      [-9.5, -18, 12],
      [9.5, -18, 12],
      [-9.5, 18, 12],
      [9.5, 18, 12],
    ],
  })

  // 3) Skyscraper PBR Materials (Glass Curtain-Wall & Art-Deco Limestone with Normal Maps + Warm Night Windows!)
  const glassMat = new T.MeshStandardNodeMaterial({
    map: tex.glassTower.albedo,
    normalMap: tex.glassTower.normal,
    roughness: 0.22,
    metalness: 0.56,
  })
  glassMat.emissiveNode = texture(tex.glassTower.emissive).rgb.mul(lamps).mul(1.75)

  const stoneMat = new T.MeshStandardNodeMaterial({
    map: tex.stoneTower.albedo,
    normalMap: tex.stoneTower.normal,
    roughness: 0.64,
    metalness: 0.14,
  })
  stoneMat.emissiveNode = texture(tex.stoneTower.emissive).rgb.mul(lamps).mul(1.65)

  const roofTrimMat = new T.MeshStandardNodeMaterial({
    color: 0x3b434b,
    roughness: 0.52,
    metalness: 0.48,
  })
  const sidewalkMat = new T.MeshStandardNodeMaterial({
    map: tex.concrete.map,
    normalMap: tex.concrete.normal,
    color: 0x9b9b95,
    roughness: 0.84,
  })

  // 4) City Block Layout with Full AABB Colliders (Zero Walk or Camera Clipping!)
  const blockCols = [-92, -62, -34, 34, 62, 92]
  const blockRows = [-92, -48, 0, 48, 92]

  for (const bx of blockCols) {
    for (const bz of blockRows) {
      if (Math.abs(bx) < 30 && Math.abs(bz) < 30) continue

      const plaza = new T.Mesh(new T.BoxGeometry(24, 0.3, 28), sidewalkMat)
      plaza.position.set(bx, 0.15, bz)
      plaza.receiveShadow = true
      root.add(plaza)

      const distCenter = Math.hypot(bx, bz)
      const downtownBoost = Math.max(0, 1 - distCenter / 135)
      const subCount =
        Math.abs(bx) === 34 && Math.abs(bz) <= 48 ? 2 : rand() < 0.55 ? 2 : 1

      for (let s = 0; s < subCount; s++) {
        const w = subCount === 2 ? 10.5 + rand() * 5 : 14 + rand() * 7
        const d = subCount === 2 ? 10 + rand() * 3.5 : 14 + rand() * 8
        const ox =
          subCount === 2
            ? (s === 0 ? -4.2 : 4.2) + (rand() - 0.5) * 2
            : (rand() - 0.5) * 3
        const oz = subCount === 2 ? (s === 0 ? -6.5 : 6.5) : (rand() - 0.5) * 3
        const h =
          18 +
          downtownBoost * (42 + rand() * 54) +
          (rand() < 0.22 ? 26 + rand() * 24 : 0)

        const isGlass = rand() < 0.54
        const bMat = isGlass ? glassMat : stoneMat
        const tower = new T.Mesh(new T.BoxGeometry(w, h, d), bMat)
        tower.position.set(bx + ox, h / 2 + 0.3, bz + oz)
        tower.castShadow = tower.receiveShadow = true
        root.add(tower)

        let totalH = h + 1.5
        if (h > 46) {
          const crownH = 5 + rand() * 10
          const crown = new T.Mesh(
            new T.BoxGeometry(w * 0.68, crownH, d * 0.68),
            bMat,
          )
          crown.position.set(bx + ox, h + crownH / 2 + 0.3, bz + oz)
          crown.castShadow = crown.receiveShadow = true
          root.add(crown)
          totalH = h + crownH + 1.5

          if (h > 72 && rand() < 0.65) {
            const spireH = 14 + rand() * 12
            const spire = new T.Mesh(
              new T.CylinderGeometry(0.12, 0.55, spireH, 6),
              roofTrimMat,
            )
            spire.position.set(bx + ox, h + crownH + spireH * 0.5, bz + oz)
            spire.castShadow = true
            root.add(spire)
            totalH += spireH
          }
        } else {
          const parapet = new T.Mesh(
            new T.BoxGeometry(w + 0.4, 0.7, d + 0.4),
            roofTrimMat,
          )
          parapet.position.set(bx + ox, h + 0.5, bz + oz)
          parapet.castShadow = true
          root.add(parapet)
        }

        // Solid building collider for Walk mode & Cinematic camera anti-clipping
        colliders.push(boxCollider(bx + ox, bz + oz, w + 0.6, d + 0.6, -1, totalH))
      }
    }
  }

  // 5) Warm Glowing Boulevard Street Lamps + Nanite-LOD Boulevard & Park Trees!
  const lampPostMat = new T.MeshStandardNodeMaterial({
    color: 0x262d33,
    roughness: 0.45,
    metalness: 0.55,
  })
  const bulbMat = new T.MeshStandardNodeMaterial({ roughness: 0.25 })
  bulbMat.colorNode = mix(color(0xc8d2d9), color(0xffe1a8), lamps)
  bulbMat.emissiveNode = color(0xffc066).mul(lamps.mul(4.5).add(0.1))

  const lampCount = 44
  const posts = new T.InstancedMesh(
    new T.CylinderGeometry(0.08, 0.13, 6.2, 8).translate(0, 3.1, 0),
    lampPostMat,
    lampCount,
  )
  const bulbs = new T.InstancedMesh(
    new T.SphereGeometry(0.26, 10, 8),
    bulbMat,
    lampCount,
  )
  posts.castShadow = posts.receiveShadow = true
  root.add(posts, bulbs)

  const treeInstances = []
  const lampSources = [
    // Pinned Central Park Pond warm glow so park trees & waterfront always shimmer nicely at night
    { x: 0, y: 5.5, z: 16, intensity: 36, distance: 34, pinned: true },
    { x: 0, y: 5.5, z: -16, intensity: 36, distance: 34, pinned: true },
  ]
  const obj = new T.Object3D()
  let li = 0
  for (let z = -96; z <= 96; z += 18) {
    for (const side of [-1, 1]) {
      if (li < lampCount) {
        obj.position.set(side * 9.5, 0, z)
        obj.rotation.set(0, 0, 0)
        obj.scale.setScalar(1)
        obj.updateMatrix()
        posts.setMatrixAt(li, obj.matrix)
        obj.position.set(side * 9.1, 6.22, z)
        obj.updateMatrix()
        bulbs.setMatrixAt(li, obj.matrix)
        colliders.push(circleCollider(side * 9.5, z, 0.35, -1, 7))
        lampSources.push({ x: side * 8.6, y: 5.8, z, intensity: 36, distance: 32 })
        li++
      }
      if (Math.abs(z) > 22) {
        treeInstances.push({
          species: Math.abs(z) % 36 === 0 ? 'sakura' : 'zelkova',
          x: side * 12.2,
          y: 0.05,
          z: z + 7,
          scale: 0.68 + rand() * 0.24,
          rotY: rand() * Math.PI * 2,
        })
      }
    }
  }
  // Lush Central Park Nanite trees ringing the reflective pond (Zelkova, Sakura & Momiji)
  for (let i = 0; i < 20; i++) {
    const a = (i / 20) * Math.PI * 2
    const tx = Math.cos(a) * 20.5
    const tz = Math.sin(a) * 18.2
    // Keep Central Park Pond vista sightline at (12.5, 14.5) crystal clear!
    if (Math.hypot(tx - 12.5, tz - 14.5) < 6.5) continue
    treeInstances.push({
      species: i % 4 === 0 ? 'sakura' : i % 4 === 2 ? 'momiji' : 'zelkova',
      x: tx,
      y: 0.04,
      z: tz,
      scale: 0.72 + rand() * 0.34,
      rotY: rand() * Math.PI * 2,
    })
  }
  posts.count = bulbs.count = li
  posts.instanceMatrix.needsUpdate = true
  bulbs.instanceMatrix.needsUpdate = true

  const naniteForest = createNaniteForest({
    parent: root,
    instances: treeInstances,
    variants: 3,
    seed: 6003,
    clockNode: clock,
    sunNode: sun,
    daylightNode: daylight,
    lodPixels: [155, 60, 18],
    shadowProxyRange: 115,
    cellSize: 34,
  })
  colliders.push(...naniteForest.colliders)

  // 6) Audited Non-Clipping Curated Vistas & Rooftop/Boulevard-Safe Cinematic Spline
  const vistas = [
    {
      name: 'Sunray Avenue',
      pos: [0, 3.2, 84],
      target: [-10, 26, -40],
    },
    {
      name: 'Central Park Pond',
      pos: [7.8, 2.8, 13.8],
      target: [-22, 16, -34],
    },
    {
      name: 'Skyline Overlook',
      pos: [0, 62, 112],
      target: [-10, 28, -24],
    },
    {
      name: 'Canyon Crosswalk',
      pos: [-50, 3.2, 28],
      target: [28, 30, -16],
    },
  ]

  // Every cinematic waypoint travels cleanly along open boulevards (X=0, Z=±28, or above skyscrapers)
  const cinematicPath = [
    [0, 14, 96],
    [0, 14, 28],
    [-16, 18, 28],
    [-16, 24, -28],
    [0, 34, -68],
    [0, 66, 48],
  ]
  const cinematicLook = [
    [-6, 26, -32],
    [-20, 26, -24],
    [12, 26, -36],
    [10, 24, 10],
    [-14, 26, 18],
    [-8, 26, -18],
  ]

  const beamAnchors = [
    { x: 0, y: 26, z: -28, width: 18, length: 145, strength: 1.1 },
    { x: -16, y: 22, z: 28, width: 17, length: 135, strength: 0.95 },
    { x: 18, y: 28, z: -68, width: 22, length: 155, strength: 1.05 },
    { x: -48, y: 30, z: -28, width: 20, length: 150, strength: 1.0 },
    { x: 48, y: 32, z: 28, width: 20, length: 145, strength: 0.95 },
    { x: 0, y: 18, z: 0, width: 22, length: 130, strength: 0.9 },
  ]

  const nightLights = createLightPool(root, {
    sources: lampSources,
    count: 8,
    color: 0xffc070,
    maxIntensity: 36,
    distance: 32,
    decay: 1.48,
  })

  function update(dt, camera) {
    nightLights.update(camera)
    if (camera) {
      naniteForest.update(camera, typeof innerHeight === 'number' ? innerHeight : 900)
    }
  }

  return {
    id: 'city',
    label: 'City',
    subtitle: 'Skyscraper Canyons & Central Park',
    root,
    getHeight: getCityHeight,
    colliders,
    spawn: [0, 1.85, 76],
    spawnYaw: 0,
    vistas,
    cinematicPath,
    cinematicLook,
    beamAnchors,
    naniteForest,
    update,
  }
}
