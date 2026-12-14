import * as T from 'three/webgpu'
import {
  positionWorld as p,
  cameraPosition,
  vec2,
  vec3,
  color,
  mix,
  texture,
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

const WORLD_SIZE = 420

export function getCityHeight(x, z) {
  // Flat architectural downtown plateau inside r < 125m, rising gently into distant skyline foothills
  const d = Math.hypot(x, z)
  const outer = T.MathUtils.smoothstep(d, 118, 200)
  if (outer <= 0) {
    // Central park reflection pond depressed slightly at (-16..16, -16..16)
    const pond = Math.hypot(x / 18, z / 15)
    if (pond < 1) return -0.9 * (1 - pond * pond)
    return 0
  }
  return outer * (22 + fbm2D(x, z, 38, 3, 709) * 18)
}

export function buildCityWorld(scene) {
  const root = new T.Group()
  const rand = random(6003)
  const tex = getTextures()

  // 1) Urban ground & distant skyline foothills
  const groundGeo = new T.PlaneGeometry(WORLD_SIZE, WORLD_SIZE, 128, 128).rotateX(
    -Math.PI / 2,
  )
  const pos = groundGeo.attributes.position
  for (let i = 0; i < pos.count; i++) {
    pos.setY(i, getCityHeight(pos.getX(i), pos.getZ(i)))
  }
  groundGeo.computeVertexNormals()

  const groundMat = new T.MeshStandardNodeMaterial({ color: 0x3b4045, roughness: 0.9 })
  const groundMesh = new T.Mesh(groundGeo, groundMat)
  groundMesh.receiveShadow = true
  root.add(groundMesh)

  // 2) Main sunlit boulevards (Sunray Avenue along Z & Grand Cross Street along X)
  const roadMat = new T.MeshStandardNodeMaterial({ map: tex.asphalt, roughness: 0.72 })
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

  // Central Park Lawn + Reflective Pond
  const parkLawn = new T.Mesh(
    new T.PlaneGeometry(48, 42).rotateX(-Math.PI / 2),
    new T.MeshStandardNodeMaterial({ color: 0x3b5d31, roughness: 0.92 }),
  )
  parkLawn.position.set(0, 0.05, 0)
  parkLawn.receiveShadow = true
  root.add(parkLawn)

  const pondMat = new T.MeshBasicNodeMaterial({ transparent: true, opacity: 0.92 })
  const pf = mx_noise_vec3(vec3(p.xz.mul(0.55).add(vec2(clock.mul(0.2), clock.mul(0.15))), clock.mul(0.18)))
  const pn = vec3(pf.x.mul(0.1), 1, pf.y.mul(0.1)).normalize()
  const pv = cameraPosition.sub(p).normalize()
  const pFres = pn.dot(pv).abs().clamp().oneMinus().pow(4.2).mul(0.84).add(0.1)
  const pSpec = pn.dot(pv.add(sun).normalize()).max(0).pow(110).mul(2.8)
  pondMat.colorNode = mix(
    color(0x1b3744).mul(mix(0.85, 0.16, night)),
    skyHorizon,
    pFres,
  ).add(warmth.mul(pSpec).mul(daylight))
  const pondMesh = new T.Mesh(
    new T.CircleGeometry(15.5, 36).rotateX(-Math.PI / 2),
    pondMat,
  )
  pondMesh.scale.set(1.12, 1, 0.92)
  pondMesh.position.set(0, 0.08, 0)
  root.add(pondMesh)

  // 3) Skyscraper PBR Materials (Glass curtain-wall & Art-Deco stone with warm dusk/night windows!)
  const glassMat = new T.MeshStandardNodeMaterial({
    map: tex.glassTower.albedo,
    roughness: 0.24,
    metalness: 0.55,
  })
  glassMat.emissiveNode = texture(tex.glassTower.emissive).rgb.mul(lamps).mul(1.75)

  const stoneMat = new T.MeshStandardNodeMaterial({
    map: tex.stoneTower.albedo,
    roughness: 0.68,
    metalness: 0.12,
  })
  stoneMat.emissiveNode = texture(tex.stoneTower.emissive).rgb.mul(lamps).mul(1.65)

  const roofTrimMat = new T.MeshStandardNodeMaterial({
    color: 0x3b434b,
    roughness: 0.55,
    metalness: 0.45,
  })
  const concreteMat = new T.MeshStandardNodeMaterial({ color: 0x8d8d89, roughness: 0.85 })

  // 4) City Block Layout: intentional skyscraper gaps framing epic Manhattanhenge sunbeams!
  const blockCols = [-92, -62, -34, 34, 62, 92]
  const blockRows = [-92, -48, 0, 48, 92]

  for (const bx of blockCols) {
    for (const bz of blockRows) {
      // Keep central park clear (handled above)
      if (Math.abs(bx) < 30 && Math.abs(bz) < 30) continue

      // Raised concrete sidewalk plaza per city block
      const plaza = new T.Mesh(new T.BoxGeometry(24, 0.3, 28), concreteMat)
      plaza.position.set(bx, 0.15, bz)
      plaza.receiveShadow = true
      root.add(plaza)

      // 1 or 2 buildings per block with varied heights creating dramatic skyline notches
      const distCenter = Math.hypot(bx, bz)
      const downtownBoost = Math.max(0, 1 - distCenter / 135)
      const subCount = Math.abs(bx) === 34 && Math.abs(bz) <= 48 ? 2 : rand() < 0.55 ? 2 : 1

      for (let s = 0; s < subCount; s++) {
        const w = subCount === 2 ? 10.5 + rand() * 5 : 14 + rand() * 7
        const d = subCount === 2 ? 10 + rand() * 3.5 : 14 + rand() * 8
        const ox = subCount === 2 ? (s === 0 ? -4.2 : 4.2) + (rand() - 0.5) * 2 : (rand() - 0.5) * 3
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

        // Architectural stepped crown / penthouse + spire on tall towers
        if (h > 46) {
          const crownH = 5 + rand() * 10
          const crown = new T.Mesh(
            new T.BoxGeometry(w * 0.68, crownH, d * 0.68),
            bMat,
          )
          crown.position.set(bx + ox, h + crownH / 2 + 0.3, bz + oz)
          crown.castShadow = crown.receiveShadow = true
          root.add(crown)

          if (h > 72 && rand() < 0.65) {
            const spire = new T.Mesh(
              new T.CylinderGeometry(0.12, 0.55, 14 + rand() * 12, 6),
              roofTrimMat,
            )
            spire.position.set(bx + ox, h + crownH + 7, bz + oz)
            spire.castShadow = true
            root.add(spire)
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
      }
    }
  }

  // 5) Boulevard Street Trees & Glowing Street Lamps
  const lampPostMat = new T.MeshStandardNodeMaterial({ color: 0x262d33, roughness: 0.5 })
  const bulbMat = new T.MeshBasicNodeMaterial()
  bulbMat.colorNode = mix(color(0xdde6ec), color(0xffc978).mul(5.5), lamps)
  const treeTrunkMat = new T.MeshStandardNodeMaterial({ color: 0x453528, roughness: 0.9 })
  const treeCrownMat = new T.MeshStandardNodeMaterial({ color: 0x3b612d, roughness: 0.86 })

  const lampCount = 44
  const posts = new T.InstancedMesh(
    new T.CylinderGeometry(0.09, 0.14, 6.2, 6).translate(0, 3.1, 0),
    lampPostMat,
    lampCount,
  )
  const bulbs = new T.InstancedMesh(
    new T.SphereGeometry(0.32, 8, 6),
    bulbMat,
    lampCount,
  )
  const streetTrunks = new T.InstancedMesh(
    new T.CylinderGeometry(0.15, 0.24, 3.2, 6).translate(0, 1.6, 0),
    treeTrunkMat,
    64,
  )
  const streetCrowns = new T.InstancedMesh(
    new T.DodecahedronGeometry(2.1, 1).translate(0, 4.6, 0),
    treeCrownMat,
    64,
  )
  for (const m of [posts, streetTrunks, streetCrowns]) {
    m.castShadow = m.receiveShadow = true
  }
  root.add(posts, bulbs, streetTrunks, streetCrowns)

  const obj = new T.Object3D()
  let li = 0,
    ti = 0
  for (let z = -96; z <= 96; z += 18) {
    for (const side of [-1, 1]) {
      if (li < lampCount) {
        obj.position.set(side * 9.5, 0, z)
        obj.rotation.set(0, 0, 0)
        obj.scale.setScalar(1)
        obj.updateMatrix()
        posts.setMatrixAt(li, obj.matrix)
        obj.position.set(side * 9.1, 6.25, z)
        obj.updateMatrix()
        bulbs.setMatrixAt(li, obj.matrix)
        li++
      }
      if (ti < 64 && Math.abs(z) > 22) {
        const s = 0.85 + rand() * 0.4
        obj.position.set(side * 12.2, 0.1, z + 7)
        obj.rotation.set(0, rand() * 6, 0)
        obj.scale.setScalar(s)
        obj.updateMatrix()
        streetTrunks.setMatrixAt(ti, obj.matrix)
        streetCrowns.setMatrixAt(ti, obj.matrix)
        ti++
      }
    }
  }
  // Park trees ringing the central pond
  for (let i = 0; i < 16 && ti < 64; i++) {
    const a = (i / 16) * Math.PI * 2
    const s = 0.9 + rand() * 0.5
    obj.position.set(Math.cos(a) * 20, 0.05, Math.sin(a) * 18)
    obj.rotation.set(0, rand() * 6, 0)
    obj.scale.setScalar(s)
    obj.updateMatrix()
    streetTrunks.setMatrixAt(ti, obj.matrix)
    streetCrowns.setMatrixAt(ti, obj.matrix)
    ti++
  }
  posts.count = bulbs.count = li
  streetTrunks.count = streetCrowns.count = ti
  for (const m of [posts, bulbs, streetTrunks, streetCrowns]) {
    m.instanceMatrix.needsUpdate = true
  }

  const vistas = [
    {
      name: 'Sunray Avenue',
      pos: [0, 3.2, 84],
      target: [-10, 26, -40],
    },
    {
      name: 'Central Park Pond',
      pos: [16, 3.6, 20],
      target: [-26, 34, -36],
    },
    {
      name: 'Skyline Overlook',
      pos: [48, 56, 86],
      target: [-18, 28, -24],
    },
    {
      name: 'Canyon Crosswalk',
      pos: [-52, 3.0, 28],
      target: [28, 32, -16],
    },
  ]

  const cinematicPath = [
    [0, 12, 92],
    [12, 18, 32],
    [-16, 28, -12],
    [-48, 42, -56],
    [42, 54, -44],
    [46, 32, 48],
  ]
  const cinematicLook = [
    [-8, 28, -32],
    [-22, 30, -34],
    [16, 26, -42],
    [10, 22, 10],
    [-20, 24, 6],
    [-10, 24, -18],
  ]

  // World-space skyscraper canyon sunbeams visible across the entire skyline!
  const beamAnchors = [
    { x: 0, y: 26, z: -28, width: 18, length: 145, strength: 1.1 },
    { x: -16, y: 22, z: 28, width: 17, length: 135, strength: 0.95 },
    { x: 18, y: 28, z: -68, width: 22, length: 155, strength: 1.05 },
    { x: -48, y: 30, z: -28, width: 20, length: 150, strength: 1.0 },
    { x: 48, y: 32, z: 28, width: 20, length: 145, strength: 0.95 },
    { x: 0, y: 18, z: 0, width: 22, length: 130, strength: 0.9 },
  ]

  return {
    id: 'city',
    label: 'City',
    subtitle: 'Skyscraper Canyons & Central Park',
    root,
    getHeight: getCityHeight,
    spawn: [0, 1.85, 76],
    spawnYaw: 0,
    vistas,
    cinematicPath,
    cinematicLook,
    beamAnchors,
    update() {},
  }
}
