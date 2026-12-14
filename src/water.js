import * as T from 'three/webgpu'
import {
  positionWorld,
  cameraPosition,
  vec2,
  vec3,
  float,
  texture,
  reflector,
  screenUV,
  mix,
  smoothstep,
  mx_noise_vec3,
  color,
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
} from './config.js'

// Periodic multi-frequency gradient + caustic ripple tile (ported from island-webgpu)
function makeRippleTile() {
  const n = 256
  const cells = 8
  const rng = random(831)
  const data = new Uint8Array(n * n * 4)
  const waves = Array.from({ length: 30 }, (_, i) => {
    const a = rng() * Math.PI * 2
    const k = 3 + (i / 30) ** 2 * 20
    return [
      Math.round(k * Math.cos(a)),
      Math.round(k * Math.sin(a)),
      rng() * 6.28,
      k,
    ]
  })
  const sites = Array.from({ length: cells ** 2 }, () => [
    0.15 + rng() * 0.7,
    0.15 + rng() * 0.7,
  ])
  const tau = Math.PI * 2
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const u = i / n
      const v = j / n
      let dx = 0
      let dz = 0
      for (const [a, b, phase, k] of waves) {
        const slope = Math.cos(tau * (a * u + b * v) + phase) / k
        dx += slope * a
        dz += slope * b
      }
      const x =
        u * cells +
        0.19 * Math.sin(tau * (v * 3 + u)) +
        0.05 * Math.cos(tau * (v * 8 - u * 3))
      const y =
        v * cells +
        0.18 * Math.sin(tau * (u * 4 - v)) +
        0.05 * Math.sin(tau * (u * 7 + v * 3))
      let closest = 9
      let second = 9
      for (let a = Math.floor(x) - 1; a <= Math.floor(x) + 1; a++) {
        for (let b = Math.floor(y) - 1; b <= Math.floor(y) + 1; b++) {
          const site =
            sites[((a + cells) % cells) + ((b + cells) % cells) * cells]
          const d = (a + site[0] - x) ** 2 + (b + site[1] - y) ** 2
          second = Math.min(second, Math.max(closest, d))
          closest = Math.min(closest, d)
        }
      }
      const index = 4 * (j * n + i)
      data[index] = T.MathUtils.clamp(128 + dx * 17, 0, 255)
      data[index + 1] = T.MathUtils.clamp(128 + dz * 17, 0, 255)
      data[index + 2] =
        255 * Math.exp(-Math.abs(Math.sqrt(second) - Math.sqrt(closest)) * 32)
      data[index + 3] = rng() * 256
    }
  }
  const tile = new T.DataTexture(data, n, n)
  tile.wrapS = tile.wrapT = T.RepeatWrapping
  tile.minFilter = T.LinearMipmapLinearFilter
  tile.magFilter = T.LinearFilter
  tile.generateMipmaps = true
  tile.needsUpdate = true
  return tile
}

export const rippleTile = makeRippleTile()

// Bake a compact height-depth map so shallow edges get Beer-Lambert clarity + littoral foam
function bakeDepthMap(depthFunc, worldSize, waterY, N = 128) {
  const data = new Uint8Array((N + 1) * (N + 1) * 4)
  for (let j = 0; j <= N; j++) {
    const z = (j / N - 0.5) * worldSize
    for (let i = 0; i <= N; i++) {
      const x = (i / N - 0.5) * worldSize
      const d = Math.max(0, waterY - depthFunc(x, z))
      const enc = Math.min(255, Math.round((d / 6.0) * 255))
      const idx = 4 * (j * (N + 1) + i)
      data[idx] = enc
      data[idx + 1] = enc
      data[idx + 2] = enc
      data[idx + 3] = 255
    }
  }
  const tex = new T.DataTexture(data, N + 1, N + 1)
  tex.wrapS = tex.wrapT = T.ClampToEdgeWrapping
  tex.minFilter = T.LinearFilter
  tex.magFilter = T.LinearFilter
  tex.needsUpdate = true
  return { tex, N }
}

/**
 * Island-webgpu grade reflective WebGPU water:
 *  - Real-time planar reflector with wave-normal distortion
 *  - Cohesive non-tiling multi-scale directional ripples & capillary detail
 *  - Dual-lobe GGX sun glitter + horizon sheen + Schlick Fresnel
 *  - Optional Beer-Lambert depth transmittance, caustic shimmer & shoreline foam
 */
export function createReflectiveWater(
  parent,
  {
    geometry,
    y = 0,
    x = 0,
    z = 0,
    flowDir = [0.25, 0.96],
    flowSpeed = 0.6,
    deepColor = 0x10333b,
    shallowColor = 0x3b7a6b,
    waveStrength = 0.72,
    reflectStrength = 0.72,
    glitterStrength = 1.0,
    resolutionScale = 0.45,
    depthFunc = null,
    worldSize = 380,
    foamStrength = 0.34,
    lanternPoints = [],
    opacity = 0.94,
    renderOrder = 2,
  },
) {
  const fLen = Math.hypot(flowDir[0], flowDir[1]) || 1
  const mainDir = vec2(flowDir[0] / fLen, flowDir[1] / fLen)
  const crossDir = vec2(-flowDir[1] / fLen, flowDir[0] / fLen)

  const mat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: true,
  })

  const p = positionWorld.xz
  const camDist = cameraPosition.sub(positionWorld).length()
  const nearDetail = smoothstep(75, 10, camDist)

  // Non-repeating macro/meso 3D domain-warp breaks grid patterns across the whole surface
  const macroNoise = mx_noise_vec3(
    vec3(p.mul(0.032).sub(mainDir.mul(clock.mul(0.04 * flowSpeed))), clock.mul(0.022)),
  )
  const mesoNoise = mx_noise_vec3(
    vec3(p.mul(0.095).sub(mainDir.mul(clock.mul(0.09 * flowSpeed))), clock.mul(0.048)),
  )
  const pWarped = p.add(macroNoise.xy.mul(3.4)).add(mesoNoise.xy.mul(1.05))
  const aniso = vec2(pWarped.dot(crossDir), pWarped.dot(mainDir))

  const procSwell = mx_noise_vec3(
    vec3(aniso.mul(vec2(0.24, 0.56)).sub(vec2(0, clock.mul(0.58 * flowSpeed))), clock.mul(0.16)),
  ).xy
  const procChop = mx_noise_vec3(
    vec3(
      aniso
        .mul(vec2(0.62, 1.38))
        .add(procSwell.mul(0.55))
        .sub(vec2(0, clock.mul(1.08 * flowSpeed))),
      clock.mul(0.3),
    ),
  ).xy

  const q = p.add(macroNoise.xy.mul(2.4)).add(mesoNoise.xy.mul(0.75))
  const chop = texture(
    rippleTile,
    vec2(q.dot(crossDir).mul(0.15), q.dot(mainDir).mul(0.27)).sub(
      vec2(0, clock.mul(0.08 * flowSpeed)),
    ),
  )
  const capillary = texture(
    rippleTile,
    vec2(
      q.dot(vec2(-0.87, 0.49)).mul(0.36),
      q.dot(vec2(0.49, 0.87)).mul(0.6),
    )
      .add(chop.rg.mul(0.1))
      .sub(vec2(0, clock.mul(0.145 * flowSpeed))),
  )
  const riffle = texture(
    rippleTile,
    vec2(
      q.dot(vec2(-0.98, 0.19)).mul(0.72),
      q.dot(vec2(0.19, 0.98)).mul(1.15),
    ).sub(vec2(0, clock.mul(0.21 * flowSpeed))),
  )

  const gust = macroNoise.z
    .mul(0.45)
    .add(mesoNoise.z.mul(0.28))
    .add(0.86)
    .clamp(0.42, 1.34)
  const procGrad = procSwell.mul(0.14).add(procChop.mul(0.095))
  const fineGrad = chop.rg
    .sub(0.5)
    .mul(0.16)
    .add(capillary.gr.sub(0.5).mul(0.125))
    .add(riffle.rg.sub(0.5).mul(0.08))
    .mul(nearDetail)
  const grad = procGrad.add(fineGrad).mul(gust).mul(waveStrength)
  const n = vec3(grad.x, 1, grad.y).normalize()

  const view = cameraPosition.sub(positionWorld).normalize()
  const nv = n.dot(view).abs().clamp()
  const half = view.add(sun).normalize()
  const nh = n.dot(half).max(0)

  const ggx = (a) => {
    const a2 = float(a).pow(2)
    return a2.div(nh.pow(2).mul(a2.sub(1)).add(1).pow(2).mul(Math.PI))
  }
  const fresnel = nv.oneMinus().pow(5).mul(0.82).add(0.035)
  const distant = smoothstep(0.42, 0.04, view.y)
  const sunPath = n.mul(view.dot(n).mul(2)).sub(view).dot(sun).clamp()
  const sheen = sunPath.pow(36).mul(distant.pow(2)).mul(0.95)
  const farRough = smoothstep(16, 130, camDist).mul(0.048)
  const glitter = ggx(farRough.add(0.022))
    .add(ggx(farRough.mul(1.4).add(0.125)).mul(0.052))
    .mul(daylight.pow(2.4).add(night.mul(0.08)))
    .mul(0.042)
    .div(nv.add(0.22))
    .add(sheen.mul(daylight.pow(2.2)))
    .mul(warmth)
    .mul(glitterStrength)

  // Live WebGPU Planar Reflector (mirrors bridges, torii, trees, mountains, skyline & sky!)
  const mirror = reflector({ resolutionScale, bounces: false })
  mirror.target.rotation.x = -Math.PI / 2
  mirror.uvNode = screenUV
    .flipX()
    .add(grad.mul(vec2(0.068, 0.21)))
    .clamp(0.002, 0.998)

  // Water body color + depth-driven Beer-Lambert shallow clarity & shoreline foam
  let bodyColor
  let shoreFoam = float(0)
  let edgeAlpha = float(opacity)
  if (depthFunc) {
    const { tex: dTex, N } = bakeDepthMap(depthFunc, worldSize, y)
    const dUv = p
      .div(worldSize)
      .add(0.5)
      .mul(N)
      .add(0.5)
      .div(N + 1)
    const depth = texture(dTex, dUv).r.mul(6.0)
    const cosWater = nv.pow(2).mul(0.5625).add(0.4375).sqrt()
    const path = depth.div(cosWater).mul(0.58)
    const clarity = path.negate().exp()
    const caustic = chop.b
      .mul(capillary.b)
      .mul(clarity)
      .mul(daylight)
      .mul(0.55)
    bodyColor = mix(color(deepColor), color(shallowColor), clarity.pow(0.75))
      .add(warmth.mul(caustic))
      .mul(warmth.mul(0.38).add(0.62))
      .mul(mix(0.86, 0.16, night))
    const littoral = depth.add(macroNoise.y.mul(0.18)).add(chop.g.sub(0.5).mul(0.12))
    shoreFoam = smoothstep(0.26, 0.02, littoral)
      .mul(smoothstep(0.1, 0.52, capillary.g.sub(0.5).add(riffle.r.sub(0.5))))
      .mul(foamStrength)
    edgeAlpha = smoothstep(0.01, 0.16, depth).mul(opacity)
  } else {
    const caustic = chop.b.mul(capillary.b).mul(daylight).mul(0.22)
    bodyColor = mix(color(deepColor), color(shallowColor), macroNoise.z.mul(0.35).add(0.45))
      .add(warmth.mul(caustic))
      .mul(warmth.mul(0.38).add(0.62))
      .mul(mix(0.86, 0.18, night))
  }

  // Optional warm lantern reflections shimmering on the water at dusk & night
  let lanternGlow = vec3(0)
  for (const [lx, lz, radius = 9] of lanternPoints) {
    const dL = p.sub(vec2(lx, lz)).add(grad.mul(2.4)).length()
    const lFactor = smoothstep(0, radius, dL).oneMinus().pow(2.8)
    lanternGlow = lanternGlow.add(color(0xff9b42).mul(lFactor).mul(lamps).mul(0.62))
  }

  const reflTint = mix(skyHorizon.mul(0.52), mirror.rgb, 0.86).mul(reflectStrength)
  mat.colorNode = mix(bodyColor, reflTint, fresnel)
    .add(glitter)
    .add(lanternGlow)
    .add(color(0xf4f0e8).mul(shoreFoam).mul(mix(0.95, 0.2, night)))
  mat.opacityNode = edgeAlpha.max(fresnel.mul(0.55)).clamp(0, 1)

  const mesh = new T.Mesh(geometry, mat)
  mesh.position.set(x, y, z)
  mesh.receiveShadow = true
  mesh.renderOrder = renderOrder
  mesh.add(mirror.target)
  parent.add(mesh)

  return { mesh, material: mat, mirror }
}
