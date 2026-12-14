import * as T from 'three/webgpu'
import {
  uv,
  positionLocal,
  vec3,
  float,
  color,
  mix,
  smoothstep,
  mx_noise_float,
} from 'three/tsl'
import { clock, night, auroraEnabled, rainAmount } from './config.js'

/**
 * Multi-curtain volumetric-look Aurora Borealis rendered 100% on the WebGPU shader:
 * - Curved 3D ribbon curtains draped across the alpine northern sky above the snowy ridges
 * - Animated lateral folding waves + fine vertical geomagnetic ray striations
 * - Physically inspired oxygen/nitrogen emission gradient:
 *     intense emerald-green lower edge (557.7 nm) + subtle pink nitrogen fringe
 *     -> luminous cyan-teal midsection -> ethereal violet-magenta upper rays (630 nm)
 * - Zero daytime or toggled-off GPU cost (group.visible toggled cleanly)
 */
export function createMountainAurora(parent) {
  const group = new T.Group()
  parent.add(group)

  const curtains = [
    // Primary grand sweeping arc directly above the main mountain valley pass
    {
      points: [
        [-215, 76, -90],
        [-130, 84, -155],
        [-38, 78, -182],
        [48, 86, -162],
        [145, 80, -110],
      ],
      height: 82,
      speed: 0.14,
      phase: 0.0,
      strength: 1.15,
      swayAmp: 12.0,
    },
    // Closer lower-altitude dancing green-cyan ribbon weaving over the northwest peaks
    {
      points: [
        [-185, 64, -68],
        [-98, 68, -124],
        [-14, 72, -142],
        [68, 68, -126],
        [135, 65, -82],
      ],
      height: 66,
      speed: 0.19,
      phase: 2.15,
      strength: 0.98,
      swayAmp: 9.5,
    },
    // High majestic outer arc with taller violet-magenta upper crown
    {
      points: [
        [-260, 96, -150],
        [-145, 108, -225],
        [-10, 102, -252],
        [118, 110, -218],
        [230, 96, -145],
      ],
      height: 105,
      speed: 0.11,
      phase: 4.3,
      strength: 0.9,
      swayAmp: 16.0,
    },
    // Dramatic S-fold ribbon right over the west ridge / Pine Cathedral sightline
    {
      points: [
        [-230, 68, -22],
        [-162, 74, -84],
        [-105, 80, -138],
        [-58, 74, -196],
        [18, 82, -225],
      ],
      height: 76,
      speed: 0.165,
      phase: 1.1,
      strength: 0.88,
      swayAmp: 11.0,
    },
    // High overhead zenith veil arching softly above the valley
    {
      points: [
        [-160, 108, -42],
        [-64, 114, -96],
        [24, 110, -112],
        [112, 116, -80],
        [176, 108, -32],
      ],
      height: 64,
      speed: 0.13,
      phase: 3.4,
      strength: 0.62,
      swayAmp: 10.5,
    },
  ]

  function buildRibbonGeometry(pts, height, segsU = 110, segsV = 16) {
    const curve = new T.CatmullRomCurve3(
      pts.map((c) => new T.Vector3(...c)),
      false,
      'centripetal',
    )
    const positions = new Float32Array((segsU + 1) * (segsV + 1) * 3)
    const uvs = new Float32Array((segsU + 1) * (segsV + 1) * 2)
    const indices = []

    const p0 = new T.Vector3()
    const tan = new T.Vector3()
    const perp = new T.Vector3()

    let ptr = 0
    let uvPtr = 0
    for (let iu = 0; iu <= segsU; iu++) {
      const u = iu / segsU
      curve.getPointAt(u, p0)
      curve.getTangentAt(u, tan)
      perp.set(-tan.z, 0, tan.x).normalize()

      for (let iv = 0; iv <= segsV; iv++) {
        const v = iv / segsV
        // Slight magnetic field line lean + graceful outward flare near top of curtain
        const tilt = v * v * 11.0
        positions[ptr++] = p0.x + perp.x * tilt
        positions[ptr++] = p0.y + v * height
        positions[ptr++] = p0.z + perp.z * tilt
        uvs[uvPtr++] = u
        uvs[uvPtr++] = v
      }
    }

    const row = segsV + 1
    for (let iu = 0; iu < segsU; iu++) {
      for (let iv = 0; iv < segsV; iv++) {
        const a = iu * row + iv
        const b = (iu + 1) * row + iv
        const c = (iu + 1) * row + iv + 1
        const d = iu * row + iv + 1
        indices.push(a, b, c, a, c, d)
      }
    }

    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.BufferAttribute(positions, 3))
    geo.setAttribute('uv', new T.BufferAttribute(uvs, 2))
    geo.setIndex(indices)
    geo.computeBoundingSphere()
    return geo
  }

  for (const cfg of curtains) {
    const geo = buildRibbonGeometry(cfg.points, cfg.height)
    const mat = new T.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      blending: T.AdditiveBlending,
      side: T.DoubleSide,
      fog: false,
    })

    const uvN = uv()
    const u = uvN.x
    const v = uvN.y
    const t = clock.mul(cfg.speed).add(cfg.phase)

    // Smooth undulating curtain folds flowing sideways along the geomagnetic arc
    const wave1 = u.mul(10.5).add(t.mul(1.85)).sin()
    const wave2 = u.mul(23.0).sub(t.mul(2.6)).cos().mul(0.45)
    const wave3 = mx_noise_float(vec3(u.mul(5.2).add(t.mul(0.5)), v.mul(0.6), t.mul(0.25)))
    const sway = wave1.add(wave2).add(wave3.mul(0.85)).mul(cfg.swayAmp)
    const vertMask = float(0.28).add(v.mul(0.72))

    mat.positionNode = positionLocal.add(
      vec3(
        sway.mul(0.55).mul(vertMask),
        wave2.mul(4.5).mul(v.oneMinus()),
        sway.mul(0.85).mul(vertMask),
      ),
    )

    // Multi-scale vertical ray striations (signature dancing aurora pillars!)
    const driftU = u.mul(16.0).add(t.mul(0.95)).add(wave1.mul(0.32))
    const broadBand = mx_noise_float(vec3(driftU.mul(0.32), v.mul(0.45), t.mul(0.35)))
      .mul(0.5)
      .add(0.5)
      .clamp()
    const rayPillars = mx_noise_float(
      vec3(driftU.mul(1.65), v.mul(0.85).sub(t.mul(0.42)), t.mul(0.55)),
    )
      .mul(0.5)
      .add(0.5)
      .clamp()
    const fineStreaks = mx_noise_float(
      vec3(u.mul(52.0).sub(t.mul(2.1)), v.mul(1.15).sub(t.mul(0.65)), t.mul(0.7)),
    )
      .mul(0.5)
      .add(0.5)
      .clamp()

    // Sharpen vertical streaks near the energetic bottom edge, soften higher up
    const streakIntensity = rayPillars
      .pow(1.45)
      .mul(0.68)
      .add(fineStreaks.pow(2.1).mul(0.52))
      .mul(smoothstep(0.18, 0.85, broadBand))

    // Curtain edge profiles: crisp glowing lower edge + tall atmospheric upper fade
    const edgeU = smoothstep(0.0, 0.16, u).mul(smoothstep(1.0, 0.84, u))
    const lowerRise = smoothstep(0.0, 0.14, v)
    const upperFade = v.oneMinus().pow(1.78)
    const brightRim = smoothstep(0.02, 0.13, v).mul(smoothstep(0.38, 0.12, v))

    // Physically inspired emission palette:
    // Lower nitrogen pink hint -> Vivid oxygen emerald -> Luminous cyan-teal -> High violet/magenta
    const emerald = color(0x28ff96)
    const cyan = color(0x16d9e8)
    const violet = color(0x8c42ff)
    const magenta = color(0xe042c8)
    const nitrogenPink = color(0xff4da8)

    let col = mix(emerald, cyan, smoothstep(0.18, 0.52, v))
    col = mix(col, violet, smoothstep(0.45, 0.78, v))
    col = mix(col, magenta, smoothstep(0.7, 0.96, v).mul(fineStreaks))
    // Subtle pulsing pink-violet fringe on the very brightest lower folds
    const pinkFringe = brightRim.mul(smoothstep(0.58, 0.92, rayPillars)).mul(0.48)
    col = mix(col, nitrogenPink, pinkFringe)

    // Visibility fades seamlessly with night cycle, user toggle, and heavy rain overcast
    const skyClear = rainAmount.mul(0.65).oneMinus()
    const vis = smoothstep(0.18, 0.72, night).mul(auroraEnabled).mul(skyClear)

    const alpha = edgeU
      .mul(lowerRise)
      .mul(upperFade)
      .mul(streakIntensity.mul(0.95).add(brightRim.mul(0.42)))
      .mul(vis)
      .mul(cfg.strength)
      .clamp(0, 1)

    mat.colorNode = col.mul(float(1.18).add(brightRim.mul(0.55)))
    mat.opacityNode = alpha

    const mesh = new T.Mesh(geo, mat)
    mesh.frustumCulled = false
    mesh.renderOrder = -4
    group.add(mesh)
  }

  // Subtle ambient emerald sky glow over the snowy peaks when Aurora is glowing
  const auroraGlow = new T.PointLight(0x36f0a8, 0, 260, 1.15)
  auroraGlow.position.set(-22, 92, -110)
  group.add(auroraGlow)

  function update() {
    const active = night.value > 0.15 && auroraEnabled.value > 0.5
    group.visible = active
    if (active) {
      const clear = 1 - rainAmount.value * 0.65
      const shimmer = 0.88 + 0.12 * Math.sin(clock.value * 0.7)
      auroraGlow.intensity =
        T.MathUtils.smoothstep(night.value, 0.18, 0.75) * clear * shimmer * 14
    } else {
      auroraGlow.intensity = 0
    }
  }

  return { group, curtains: curtains.length, update }
}
