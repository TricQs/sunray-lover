import * as T from 'three/webgpu'
import {
  positionLocal,
  instanceIndex,
  hash,
  uv,
  vec3,
  float,
  color,
  mix,
  smoothstep,
} from 'three/tsl'
import { clock, lamps, night, fireworksEnabled, rainAmount, random } from './config.js'
import { boxCollider, circleCollider } from './collision.js'

/**
 * 1) GPU-Animated Floating Sky Lanterns (Tenro / Sky Lanterns) drifting upward across
 *    the Japanese village river, bridge, festival street, and highland shrine at night.
 *    100% animated in the WebGPU vertex shader (zero CPU per-lantern loop!).
 */
export function createSkyLanterns(parent, count = 88) {
  // Tapered Japanese sky lantern cylinder with open glowing flame base
  const geo = new T.CylinderGeometry(0.32, 0.21, 0.72, 8, 1, false)
  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: false,
  })

  const id = instanceIndex.toFloat()
  const sx = hash(id.mul(1.73).add(13.1))
  const sz = hash(id.mul(2.91).add(41.7))
  const phase = hash(id.mul(4.19).add(83.3))
  const spdSeed = hash(id.mul(6.37).add(127.9))

  // Spread lanterns gracefully across the village valley, river & shrine hillside
  const baseX = sx.sub(0.5).mul(112.0)
  const baseZ = sz.sub(0.5).mul(138.0).sub(22.0)
  const speed = float(0.015).add(spdSeed.mul(0.014))
  const life = phase.add(clock.mul(speed)).fract()

  const riseY = float(4.0).add(life.mul(74.0))
  const swayAngle = clock.mul(float(0.55).add(spdSeed.mul(0.35))).add(phase.mul(25.0))
  const driftX = swayAngle.sin().mul(3.2).add(life.mul(5.5))
  const driftZ = swayAngle.cos().mul(2.4).sub(life.mul(3.0))

  // Gentle breeze tilt & scale breathing
  const scale = float(0.75).add(spdSeed.mul(0.55))
  const local = positionLocal.mul(scale)
  const tilt = swayAngle.sin().mul(0.11)
  const tiltedLocal = vec3(
    local.x.add(local.y.mul(tilt)),
    local.y,
    local.z.add(local.y.mul(tilt.mul(0.6))),
  )

  mat.positionNode = vec3(baseX.add(driftX), riseY, baseZ.add(driftZ)).add(tiltedLocal)

  // Warm paper gradient: bright golden candle heart at bottom -> rich amber-orange -> warm vermilion top
  const v = uv().y
  const flicker = clock
    .mul(float(5.2).add(spdSeed.mul(3.8)))
    .add(phase.mul(62.0))
    .sin()
    .mul(0.09)
    .add(0.95)
  const coreCol = mix(color(0xfff6c4), color(0xffa43c), smoothstep(0.05, 0.58, v))
  const bodyCol = mix(coreCol, color(0xe85a1c), smoothstep(0.55, 1.0, v))

  const fadeIn = smoothstep(0.0, 0.1, life)
  const fadeOut = smoothstep(1.0, 0.84, life)
  const nightFade = smoothstep(0.08, 0.55, lamps)
  const rainFade = rainAmount.mul(0.45).oneMinus()

  mat.colorNode = bodyCol.mul(flicker).mul(1.45)
  mat.opacityNode = fadeIn.mul(fadeOut).mul(nightFade).mul(rainFade).mul(0.94)

  const mesh = new T.InstancedMesh(geo, mat, count)
  mesh.frustumCulled = false
  mesh.renderOrder = 8
  const idMat = new T.Matrix4()
  for (let i = 0; i < count; i++) {
    mesh.setMatrixAt(i, idMat)
  }
  mesh.instanceMatrix.needsUpdate = true
  parent.add(mesh)

  function update() {
    mesh.visible = lamps.value > 0.04
  }

  return { mesh, count, update }
}

/**
 * 2) Anime-Style Japanese Summer Festival Fireworks (Hanabi) over the Village night sky!
 *    - Authentic Kiku (chrysanthemum), Botan (double-ring peony), and Kamuro (golden willow) bursts
 *    - Rising golden rocket comet with glowing spark tail -> spherical 3D expansion -> graceful gravity droop
 *    - Elongated radial anime sparkle streaks + momentary sky/water color flash light
 *    - Toggleable ON/OFF via fireworksEnabled uniform (zero GPU/CPU cost during daytime or when OFF)
 */
export function createAnimeFireworks(parent) {
  const group = new T.Group()
  parent.add(group)

  const rand = random(9021)
  const SHELL_COUNT = 4
  const STARS_PER_SHELL = 112
  const TRAIL_STEPS = 2 // 2 elongated trailing streaks per star for lush anime motion blur
  const MAX_STARS = SHELL_COUNT * (STARS_PER_SHELL + 1)
  const MAX_TRAILS = SHELL_COUNT * (STARS_PER_SHELL * TRAIL_STEPS + 6)

  // Curated vibrant Japanese Hanabi palettes: [outerColor, innerRingColor, flashColor]
  const PALETTES = [
    [new T.Color(0xff5e9c), new T.Color(0xffe799), new T.Color(0xff84b4)], // Sakura Pink + Warm Gold
    [new T.Color(0x38e8ff), new T.Color(0xfff4d6), new T.Color(0x66e6ff)], // Cyan Starlight + Pearl
    [new T.Color(0xffbe42), new T.Color(0xff5a2c), new T.Color(0xffb44c)], // Classic Golden Willow + Vermilion
    [new T.Color(0xb770ff), new T.Color(0x52ffca), new T.Color(0xc28aff)], // Wisteria Violet + Jade Mint
    [new T.Color(0xff7246), new T.Color(0xffe87a), new T.Color(0xff8c52)], // Vermilion Peony + Sun Gold
  ]

  // Launch positions framed cleanly behind/around the valley & highland shrine
  const LAUNCH_SITES = [
    { x: -34, z: -102, y0: 20, apexY: 74 },
    { x: 34, z: -96, y0: 18, apexY: 72 },
    { x: 2, z: -124, y0: 24, apexY: 86 },
    { x: -18, z: -112, y0: 22, apexY: 78 },
    { x: 24, z: -114, y0: 22, apexY: 82 },
  ]

  // Star heads (bright additive glowing orbs)
  const starGeo = new T.IcosahedronGeometry(0.42, 0)
  const starMat = new T.MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    fog: false,
  })
  const starMesh = new T.InstancedMesh(starGeo, starMat, MAX_STARS)
  starMesh.frustumCulled = false
  starMesh.renderOrder = 12
  group.add(starMesh)

  // Radial velocity-aligned streaks (signature anime Hanabi trailing arcs!)
  const trailGeo = new T.BoxGeometry(0.14, 1.0, 0.14)
  const trailMat = new T.MeshBasicNodeMaterial({
    color: 0xffffff,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    fog: false,
  })
  const trailMesh = new T.InstancedMesh(trailGeo, trailMat, MAX_TRAILS)
  trailMesh.frustumCulled = false
  trailMesh.renderOrder = 11
  group.add(trailMesh)

  // Momentary burst flash light illuminating shrine roofs, sakura trees & reflective river!
  const flashLight = new T.PointLight(0xffb86c, 0, 180, 1.2)
  flashLight.position.set(0, 74, -104)
  group.add(flashLight)

  // Pre-generate Fibonacci sphere burst directions so shells form crisp symmetric Japanese Hanabi!
  const baseDirs = []
  const goldenAngle = Math.PI * (3 - Math.sqrt(5))
  for (let i = 0; i < STARS_PER_SHELL; i++) {
    const y = 1 - (i / (STARS_PER_SHELL - 1)) * 2
    const rad = Math.sqrt(Math.max(0, 1 - y * y))
    const theta = goldenAngle * i
    baseDirs.push(new T.Vector3(Math.cos(theta) * rad, y, Math.sin(theta) * rad))
  }

  function createShellState(slotIdx) {
    return {
      slotIdx,
      age: -slotIdx * 1.35 - 0.15, // Staggered rhythm right from the start!
      launchDur: 1.1,
      burstDur: 3.1,
      cooldown: 0.75,
      siteIdx: slotIdx % LAUNCH_SITES.length,
      paletteIdx: slotIdx % PALETTES.length,
      style: slotIdx % 3, // 0: Kiku, 1: Botan double-ring, 2: Golden Willow
      burstRadius: 17,
      spinY: 0,
      ox: 0,
      oy: 0,
      oz: 0,
      bx: 0,
      by: 74,
      bz: -102,
      jitter: Array.from({ length: STARS_PER_SHELL }, () => ({
        speedMul: 0.88 + rand() * 0.24,
        twinklePhase: rand() * Math.PI * 2,
        isInner: rand() < 0.34,
      })),
    }
  }

  function resetShell(s, immediateDelay = 0.4) {
    s.siteIdx = Math.floor(rand() * LAUNCH_SITES.length)
    s.paletteIdx = Math.floor(rand() * PALETTES.length)
    s.style = Math.floor(rand() * 3)
    const site = LAUNCH_SITES[s.siteIdx]
    s.ox = site.x + (rand() - 0.5) * 14
    s.oy = site.y0
    s.oz = site.z + (rand() - 0.5) * 12
    s.bx = s.ox + (rand() - 0.5) * 8
    s.by = site.apexY + (rand() - 0.5) * 12
    s.bz = s.oz + (rand() - 0.5) * 6
    s.launchDur = 0.95 + rand() * 0.35
    s.burstDur = s.style === 2 ? 3.55 : 2.85 + rand() * 0.45
    s.burstRadius = s.style === 2 ? 21 : 15 + rand() * 5.5
    s.spinY = rand() * Math.PI * 2
    s.age = -immediateDelay
  }

  const shells = Array.from({ length: SHELL_COUNT }, (_, i) => {
    const s = createShellState(i)
    resetShell(s, i * 1.15)
    // Start slot 0 already mid-bloom at t=0 so screenshots & instant night previews immediately showcase Hanabi!
    if (i === 0) s.age = s.launchDur + 0.45
    return s
  })

  const dummy = new T.Object3D()
  const tmpColor = new T.Color()
  const goldCol = new T.Color(0xffdfa0)
  const upVec = new T.Vector3(0, 1, 0)
  const dirVec = new T.Vector3()
  const posNow = new T.Vector3()
  const posPrev = new T.Vector3()
  const zeroMat = new T.Matrix4().makeScale(0, 0, 0)

  // Initialize matrices cleanly
  for (let i = 0; i < MAX_STARS; i++) {
    starMesh.setMatrixAt(i, zeroMat)
    starMesh.setColorAt(i, goldCol)
  }
  for (let i = 0; i < MAX_TRAILS; i++) {
    trailMesh.setMatrixAt(i, zeroMat)
    trailMesh.setColorAt(i, goldCol)
  }
  starMesh.instanceMatrix.needsUpdate = true
  trailMesh.instanceMatrix.needsUpdate = true

  function update(dt) {
    const nightVis = T.MathUtils.smoothstep(night.value, 0.16, 0.58)
    const active = nightVis > 0.02 && fireworksEnabled.value > 0.5
    group.visible = active
    if (!active) {
      flashLight.intensity = 0
      return
    }

    const stepDt = Math.min(0.05, Math.max(0.001, dt || 1 / 60))
    const rainAtten = 1 - rainAmount.value * 0.45
    const masterGain = nightVis * rainAtten

    let starPtr = 0
    let trailPtr = 0
    let bestFlash = 0

    for (const s of shells) {
      s.age += stepDt
      const totalLife = s.launchDur + s.burstDur
      if (s.age > totalLife + s.cooldown) {
        resetShell(s, 0.35 + rand() * 0.9)
      }
      if (s.age < 0 || s.age > totalLife) continue

      const pal = PALETTES[s.paletteIdx]

      if (s.age < s.launchDur) {
        // Phase 1: Rising Golden Comet Rocket with Spark Trail
        const u = s.age / s.launchDur
        const easeY = 1 - (1 - u) * (1 - u)
        const cx = T.MathUtils.lerp(s.ox, s.bx, u)
        const cy = T.MathUtils.lerp(s.oy, s.by, easeY)
        const cz = T.MathUtils.lerp(s.oz, s.bz, u)

        if (starPtr < MAX_STARS) {
          dummy.position.set(cx, cy, cz)
          dummy.quaternion.identity()
          dummy.scale.setScalar(1.35 * masterGain)
          dummy.updateMatrix()
          starMesh.setMatrixAt(starPtr, dummy.matrix)
          starMesh.setColorAt(starPtr, goldCol)
          starPtr++
        }

        // Comet spark trail segments behind the rising shell
        for (let k = 1; k <= 5; k++) {
          const tu = Math.max(0, u - k * 0.042)
          const tEase = 1 - (1 - tu) * (1 - tu)
          const tx = T.MathUtils.lerp(s.ox, s.bx, tu)
          const ty = T.MathUtils.lerp(s.oy, s.by, tEase)
          const tz = T.MathUtils.lerp(s.oz, s.bz, tu)
          if (trailPtr < MAX_TRAILS) {
            dummy.position.set(tx, ty, tz)
            dummy.quaternion.identity()
            const fade = (1 - k / 6) * masterGain
            dummy.scale.set(0.85, 2.4 * fade, 0.85)
            dummy.updateMatrix()
            trailMesh.setMatrixAt(trailPtr, dummy.matrix)
            tmpColor.copy(goldCol).multiplyScalar(fade * 0.9)
            trailMesh.setColorAt(trailPtr, tmpColor)
            trailPtr++
          }
        }
        continue
      }

      // Phase 2: Spherical Anime Hanabi Burst (Kiku / Double-Ring Botan / Golden Willow)
      const bt = s.age - s.launchDur
      const norm = bt / s.burstDur
      const drag = s.style === 2 ? 2.15 : 2.75
      const gravity = s.style === 2 ? 3.2 : 2.35
      const cosS = Math.cos(s.spinY)
      const sinS = Math.sin(s.spinY)

      // Flash illumination on burst ignition
      if (bt < 0.55) {
        const f = Math.exp(-bt * 6.5) * masterGain
        if (f > bestFlash) {
          bestFlash = f
          flashLight.position.set(s.bx, s.by, s.bz)
          flashLight.color.copy(pal[2])
        }
      }

      // Central brief core bloom flash
      if (bt < 0.28 && starPtr < MAX_STARS) {
        const coreScale = (1 - bt / 0.28) * 6.5 * masterGain
        dummy.position.set(s.bx, s.by, s.bz)
        dummy.quaternion.identity()
        dummy.scale.setScalar(coreScale)
        dummy.updateMatrix()
        starMesh.setMatrixAt(starPtr, dummy.matrix)
        tmpColor.setHex(0xfff5dc).multiplyScalar(1.3)
        starMesh.setColorAt(starPtr, tmpColor)
        starPtr++
      }

      const evalPos = (tSec, dir, radScale, out) => {
        const rx = dir.x * cosS - dir.z * sinS
        const rz = dir.x * sinS + dir.z * cosS
        const exp = (1 - Math.exp(-tSec * drag)) * s.burstRadius * radScale
        const drop = 0.5 * gravity * tSec * tSec
        out.set(s.bx + rx * exp, s.by + dir.y * exp - drop, s.bz + rz * exp)
      }

      const fadeEnvelope =
        T.MathUtils.smoothstep(norm, 0.0, 0.06) *
        Math.pow(Math.max(0, 1 - norm), s.style === 2 ? 1.18 : 1.45)

      for (let i = 0; i < STARS_PER_SHELL; i++) {
        const dir = baseDirs[i]
        const j = s.jitter[i]
        const isInnerRing = s.style === 1 && j.isInner
        const radScale = (isInnerRing ? 0.54 : 1.0) * j.speedMul

        evalPos(bt, dir, radScale, posNow)

        // Anime sparkle strobe near tail end of burst
        const twinkle =
          norm > 0.45
            ? 0.55 + 0.45 * Math.sin(bt * 24 + j.twinklePhase)
            : 1.0
        const lum = fadeEnvelope * twinkle * masterGain
        if (lum <= 0.025) continue

        // Color transition: brilliant hot white-gold core -> vivid hue -> warm ember fade
        if (s.style === 2) {
          tmpColor.setHex(0xffe18c).lerp(pal[0], norm * 0.42)
        } else {
          tmpColor.copy(isInnerRing ? pal[1] : pal[0])
          if (bt < 0.22) tmpColor.lerp(goldCol, 1 - bt / 0.22)
        }
        tmpColor.multiplyScalar(lum * 1.45)

        if (starPtr < MAX_STARS) {
          dummy.position.copy(posNow)
          dummy.quaternion.identity()
          const starSc = (0.72 + (1 - norm) * 0.85) * (isInnerRing ? 0.82 : 1.08)
          dummy.scale.setScalar(starSc)
          dummy.updateMatrix()
          starMesh.setMatrixAt(starPtr, dummy.matrix)
          starMesh.setColorAt(starPtr, tmpColor)
          starPtr++
        }

        // Elongated velocity-aligned anime trailing streaks behind every star!
        for (let step = 0; step < TRAIL_STEPS; step++) {
          if (trailPtr >= MAX_TRAILS) break
          const tA = Math.max(0, bt - step * 0.14)
          const tB = Math.max(0, bt - (step + 1) * (s.style === 2 ? 0.22 : 0.16))
          if (tA <= tB + 0.005) continue
          evalPos(tA, dir, radScale, posNow)
          evalPos(tB, dir, radScale, posPrev)
          dirVec.subVectors(posNow, posPrev)
          const segLen = dirVec.length()
          if (segLen < 0.06) continue

          dummy.position.copy(posNow).add(posPrev).multiplyScalar(0.5)
          dirVec.divideScalar(segLen)
          dummy.quaternion.setFromUnitVectors(upVec, dirVec)
          const thick = step === 0 ? 1.05 : 0.72
          dummy.scale.set(thick, segLen * 1.12, thick)
          dummy.updateMatrix()
          trailMesh.setMatrixAt(trailPtr, dummy.matrix)
          tmpColor.multiplyScalar(step === 0 ? 0.82 : 0.48)
          trailMesh.setColorAt(trailPtr, tmpColor)
          trailPtr++
        }
      }
    }

    // Zero out unused instance slots cleanly
    for (let i = starPtr; i < MAX_STARS; i++) starMesh.setMatrixAt(i, zeroMat)
    for (let i = trailPtr; i < MAX_TRAILS; i++) trailMesh.setMatrixAt(i, zeroMat)

    starMesh.instanceMatrix.needsUpdate = true
    if (starMesh.instanceColor) starMesh.instanceColor.needsUpdate = true
    trailMesh.instanceMatrix.needsUpdate = true
    if (trailMesh.instanceColor) trailMesh.instanceColor.needsUpdate = true

    flashLight.intensity = bestFlash * 85
  }

  return { group, shells: SHELL_COUNT, update }
}

/**
 * 3) Japanese Summer Festival (Natsu Matsuri) village props:
 *    - Authentic wooden Yatai stalls with colorful noren awnings & glowing chochin lanterns
 *    - High overhead festoon garlands of glowing red/cream/gold paper chochin spanning the stone road
 */
export function buildFestivalProps(
  parent,
  {
    getHeight,
    pathCenterX,
    darkTimberMat,
    plasterMat,
    vermilionMat,
    chochinMat,
    goldMat,
    colliders,
    toroSources,
  },
) {
  const festivalGroup = new T.Group()
  parent.add(festivalGroup)

  const creamLanternMat = new T.MeshStandardNodeMaterial({ roughness: 0.5 })
  creamLanternMat.colorNode = color(0xfff4d8)
  creamLanternMat.emissiveNode = color(0xffc966).mul(lamps.mul(2.8).add(0.26))

  const goldLanternMat = new T.MeshStandardNodeMaterial({ roughness: 0.48 })
  goldLanternMat.colorNode = color(0xf5a638)
  goldLanternMat.emissiveNode = color(0xff942e).mul(lamps.mul(2.5).add(0.24))

  const cordMat = new T.MeshStandardNodeMaterial({ color: 0x1d1b18, roughness: 0.9 })

  // A) 4 Traditional Matsuri Yatai Food & Game Stalls flanking the southern village approach!
  const yataiSpecs = [
    { z: 14, side: -1, awning: 0xc42f23, trim: 0xfff2dc }, // Takoyaki Crimson
    { z: 24, side: 1, awning: 0x224c8a, trim: 0xf4e8d2 },  // Kingyo-sukui Indigo
    { z: 32, side: -1, awning: 0xd17e24, trim: 0xfff5dc }, // Taiyaki Amber
    { z: 38, side: 1, awning: 0xb8385c, trim: 0xffeef2 },  // Dango Sakura-Red
  ]

  for (const spec of yataiSpecs) {
    const cx = pathCenterX(spec.z) + spec.side * 6.4
    const cy = getHeight(cx, spec.z)
    const stall = new T.Group()
    stall.position.set(cx, cy - 0.15, spec.z)
    // Face inward toward the flagstone street
    stall.rotation.y = spec.side < 0 ? Math.PI * 0.5 : -Math.PI * 0.5

    const w = 3.8
    const d = 2.4
    const h = 2.7

    // 4 Corner timber posts
    for (const px of [-w * 0.46, w * 0.46]) {
      for (const pz of [-d * 0.44, d * 0.44]) {
        const post = new T.Mesh(new T.BoxGeometry(0.14, h, 0.14), darkTimberMat)
        post.position.set(px, h * 0.5, pz)
        post.castShadow = true
        stall.add(post)
      }
    }

    // Wooden serving counter + warm plaster lower front apron
    const counter = new T.Mesh(new T.BoxGeometry(w, 0.12, 0.72), darkTimberMat)
    counter.position.set(0, 1.0, d * 0.34)
    counter.castShadow = counter.receiveShadow = true
    stall.add(counter)

    const apron = new T.Mesh(new T.BoxGeometry(w - 0.16, 0.92, 0.12), plasterMat)
    apron.position.set(0, 0.48, d * 0.46)
    apron.castShadow = apron.receiveShadow = true
    stall.add(apron)

    // Back wall panel
    const backWall = new T.Mesh(new T.BoxGeometry(w - 0.12, h - 0.3, 0.1), darkTimberMat)
    backWall.position.set(0, (h - 0.3) * 0.5, -d * 0.44)
    backWall.castShadow = true
    stall.add(backWall)

    // Slanted cloth canopy roof + decorative hanging noren valance
    const awningMat = new T.MeshStandardNodeMaterial({ color: spec.awning, roughness: 0.78 })
    const roof = new T.Mesh(new T.BoxGeometry(w + 0.65, 0.12, d + 0.85), awningMat)
    roof.position.set(0, h + 0.08, 0.05)
    roof.rotation.x = 0.16
    roof.castShadow = true
    stall.add(roof)

    const trimMat = new T.MeshStandardNodeMaterial({ color: spec.trim, roughness: 0.8 })
    for (let n = -2; n <= 2; n++) {
      const noren = new T.Mesh(
        new T.BoxGeometry(0.64, 0.46, 0.05),
        n % 2 === 0 ? awningMat : trimMat,
      )
      noren.position.set(n * 0.72, h - 0.28, d * 0.48)
      stall.add(noren)
    }

    // Glowing paper chochin lanterns strung under the front eave of each Yatai!
    for (let l = -1; l <= 1; l++) {
      const bulb = new T.Mesh(
        new T.SphereGeometry(0.21, 10, 8),
        l === 0 ? creamLanternMat : chochinMat,
      )
      bulb.scale.set(0.85, 1.28, 0.85)
      bulb.position.set(l * 1.18, h - 0.62, d * 0.62)
      stall.add(bulb)
    }

    // Subtle brass bowl / jar props on the counter
    const pot = new T.Mesh(new T.CylinderGeometry(0.22, 0.18, 0.24, 8), goldMat)
    pot.position.set(-0.75, 1.18, d * 0.32)
    stall.add(pot)

    festivalGroup.add(stall)
    colliders.push(boxCollider(cx, spec.z, d + 0.4, w + 0.3, cy - 1, cy + h + 1))
    toroSources.push({ x: cx - spec.side * 1.6, y: cy + 2.4, z: spec.z, intensity: 24, distance: 26 })
  }

  // B) Overhead Chochin Festival Lantern Garlands arching high across the southern village street!
  const garlandZs = [9, 17, 25, 33, 41]
  const lanternMats = [chochinMat, creamLanternMat, goldLanternMat]
  for (let gIdx = 0; gIdx < garlandZs.length; gIdx++) {
    const gz = garlandZs[gIdx]
    const cx = pathCenterX(gz)
    const span = 10.4
    const leftX = cx - span * 0.5
    const rightX = cx + span * 0.5
    const leftY = getHeight(leftX, gz)
    const rightY = getHeight(rightX, gz)
    const topY = Math.max(leftY, rightY) + 5.35

    // Two slender wooden festival poles flanking the road
    for (const [px, py] of [
      [leftX, leftY],
      [rightX, rightY],
    ]) {
      const poleH = topY - py + 0.6
      const pole = new T.Mesh(new T.CylinderGeometry(0.08, 0.11, poleH, 7), darkTimberMat)
      pole.position.set(px, py + poleH * 0.5 - 0.1, gz)
      pole.castShadow = true
      festivalGroup.add(pole)

      const cap = new T.Mesh(new T.SphereGeometry(0.12, 7, 6), vermilionMat)
      cap.position.set(px, topY + 0.55, gz)
      festivalGroup.add(cap)
      colliders.push(circleCollider(px, gz, 0.28, py - 1, topY + 1))
    }

    // Gentle catenary cable + 7 glowing chochin paper lanterns suspended high above the street!
    const segs = 8
    for (let s = 0; s < segs; s++) {
      const t0 = s / segs
      const t1 = (s + 1) / segs
      const x0 = T.MathUtils.lerp(leftX, rightX, t0)
      const x1 = T.MathUtils.lerp(leftX, rightX, t1)
      const y0 = topY - Math.sin(t0 * Math.PI) * 0.72
      const y1 = topY - Math.sin(t1 * Math.PI) * 0.72
      const len = Math.hypot(x1 - x0, y1 - y0)
      const wire = new T.Mesh(new T.BoxGeometry(len + 0.04, 0.035, 0.035), cordMat)
      wire.position.set((x0 + x1) * 0.5, (y0 + y1) * 0.5, gz)
      wire.rotation.z = Math.atan2(y1 - y0, x1 - x0)
      festivalGroup.add(wire)
    }

    for (let k = 1; k <= 7; k++) {
      const u = k / 8
      const lx = T.MathUtils.lerp(leftX, rightX, u)
      const ly = topY - Math.sin(u * Math.PI) * 0.72 - 0.34
      const lamp = new T.Mesh(
        new T.SphereGeometry(0.22, 9, 7),
        lanternMats[(k + gIdx) % lanternMats.length],
      )
      lamp.scale.set(0.84, 1.32, 0.84)
      lamp.position.set(lx, ly, gz)
      festivalGroup.add(lamp)
    }
  }

  return { group: festivalGroup, stalls: yataiSpecs.length, garlands: garlandZs.length }
}
