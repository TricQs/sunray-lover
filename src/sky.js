import * as T from 'three/webgpu'
import {
  positionWorld,
  cameraPosition,
  mix,
  mx_noise_float,
  smoothstep,
  uniform,
  hash,
  vec2,
  vec3,
  float,
  color,
} from 'three/tsl'
import {
  sun,
  clock,
  daylight,
  night,
  golden,
  lamps,
  warmth,
  skyHorizon,
  skyZenith,
  rayHaze,
  cloudGaps,
  auroraEnabled,
  rainAmount,
} from './config.js'

// Hour, horizon, zenith, cloud highlight, sun/moon key tint, key intensity, base fog density
const SKY_KEYS = [
  [0, 0x1e314c, 0x091326, 0x2c3f5e, 0xa8c9ff, 0.48, 0.0029],
  [4.8, 0x263858, 0x0d1832, 0x394d72, 0xb2d1ff, 0.46, 0.0034],
  [5.6, 0x9e5e68, 0x1c2b56, 0xd48d7e, 0xff9a62, 0.62, 0.0042],
  [6.2, 0xf2a062, 0x3b6091, 0xffcf9e, 0xffb16b, 1.5, 0.0046],
  [7.8, 0xdde0dc, 0x3c7cb8, 0xfff4e2, 0xffe6bd, 2.5, 0.0036],
  [11.5, 0xbcdaf0, 0x2468ab, 0xffffff, 0xfff8ec, 2.95, 0.0026],
  [14.8, 0xc3dcf0, 0x2a70b0, 0xfffdf8, 0xfff4e2, 2.8, 0.0028],
  [16.6, 0xe8bc8b, 0x3f6ea0, 0xffe2bc, 0xffcf88, 2.35, 0.0039],
  [17.45, 0xf29354, 0x324d80, 0xffbc80, 0xff9f4e, 1.8, 0.0045],
  [18.15, 0xc96254, 0x222d5b, 0xe88678, 0xff7748, 0.92, 0.0044],
  [19.0, 0x453e66, 0x131c3d, 0x524d78, 0xa2c3f8, 0.54, 0.0035],
  [20.2, 0x203452, 0x0a1428, 0x2f4364, 0xa8c9ff, 0.48, 0.003],
  [24, 0x1e314c, 0x091326, 0x2c3f5e, 0xa8c9ff, 0.48, 0.0029],
].map(([h, ...rest]) => [h, ...rest.map((v, i) => (i < 4 ? new T.Color(v) : v))])

const smooth = T.MathUtils.smoothstep
const lerp = T.MathUtils.lerp

export function createSky(scene) {
  const cloudColor = uniform(new T.Color(0xffe2bc))

  const skyMat = new T.MeshBasicNodeMaterial({
    side: T.BackSide,
    depthWrite: false,
    fog: false,
  })
  const dir = positionWorld.sub(cameraPosition).normalize()
  const skyUV = dir.xz
    .div(dir.y.max(0.025).add(0.1))
    .mul(1.25)
    .add(vec2(clock.mul(0.0065), clock.mul(0.0022)))

  // Layered wispy & cumulus clouds with bright Mie silver-lining near the sun
  const c1 = mx_noise_float(vec3(skyUV, clock.mul(0.008)))
  const c2 = mx_noise_float(vec3(skyUV.mul(2.9).add(vec2(3.1, -1.7)), clock.mul(0.015)))
  const c3 = mx_noise_float(vec3(skyUV.mul(7.4), clock.mul(0.022)))
  const vapor = c1.mul(0.62).add(c2.mul(0.28)).add(c3.mul(0.1))
  const clearCover = smoothstep(0.06, 0.56, vapor).mul(cloudGaps.mul(0.55).add(0.45))
  const rainCover = smoothstep(-0.32, 0.35, vapor).mul(0.92).add(0.14).clamp()
  const cover = mix(clearCover, rainCover, rainAmount)

  const sunDot = dir.dot(sun).clamp(0, 1)
  const horizonGrad = smoothstep(-0.02, 0.62, dir.y).pow(0.54)
  const baseSky = mix(skyHorizon, skyZenith, horizonGrad)

  // Warm Mie horizon glow around the sun (softened under rain clouds)
  const dryFactor = rainAmount.mul(0.78).oneMinus()
  const mieGlow = sunDot.pow(7).mul(0.48).add(sunDot.pow(42).mul(0.65))
  const cloudSilver = sunDot.pow(12).mul(0.75).add(0.25)
  const rainCloudCol = mix(color(0x1b2636), color(0x5d6d7e), daylight)
  const litCloud = mix(
    cloudColor.add(warmth.mul(cloudSilver).mul(daylight).mul(0.5)),
    rainCloudCol,
    rainAmount.mul(0.72),
  )
  const cloudySky = mix(
    baseSky.add(warmth.mul(mieGlow).mul(daylight).mul(dryFactor).mul(0.42)),
    litCloud,
    cover.mul(smoothstep(0.01, 0.28, dir.y)).mul(mix(float(0.82), float(0.94), rainAmount)),
  )

  // Crisp stars at night
  const starCoord = dir.xz.div(dir.y.max(0).add(1)).mul(185)
  const starId = starCoord.floor().dot(vec2(1, 512)).add(91000)
  const starSeed = hash(starId)
  const starOff = vec2(hash(starId.add(210000)), hash(starId.add(520000)))
    .mul(0.6)
    .add(0.2)
  const starDist = starCoord.fract().sub(starOff).length()
  const twinkle = clock.mul(1.4).add(starId.mul(0.08)).sin().mul(0.28).add(0.78)
  const stars = float(1)
    .sub(smoothstep(0.012, 0.19, starDist))
    .mul(smoothstep(0.91, 1, starSeed))
    .mul(twinkle)
    .mul(night)
    .mul(smoothstep(0.05, 0.25, dir.y))
    .mul(color(0xd8ebff))

  const disc = smoothstep(0.99945, 0.99972, sunDot)
  const solarCorona = sunDot.pow(140).mul(1.8).add(disc.mul(12))
  const moonCorona = sunDot.pow(240).mul(0.75).add(disc.mul(3.5))
  const celestial = warmth.mul(
    solarCorona.mul(daylight).add(moonCorona.mul(night)),
  )

  skyMat.colorNode = cloudySky.add(
    celestial.add(stars).mul(cover.mul(0.72).oneMinus()),
  )
  const dome = new T.Mesh(new T.SphereGeometry(620, 48, 30), skyMat)
  dome.renderOrder = -10
  scene.add(dome)

  // Key sunlight with huge long-range shadow frustum (±185m, 2048x2048) so volumetric
  // GodraysNode raymarches true sunbeams across distant mountains, villages, and skylines!
  const keyLight = new T.DirectionalLight(0xffd49e, 2.4)
  keyLight.castShadow = true
  keyLight.shadow.mapSize.set(1536, 1536)
  keyLight.shadow.autoUpdate = false
  keyLight.shadow.needsUpdate = true
  Object.assign(keyLight.shadow.camera, {
    left: -185,
    right: 185,
    top: 185,
    bottom: -185,
    near: 1,
    far: 560,
  })
  keyLight.shadow.camera.updateProjectionMatrix()
  keyLight.shadow.bias = -0.0005
  keyLight.shadow.normalBias = 0.08

  const hemi = new T.HemisphereLight(0xd9ecff, 0x5c5848, 0.95)
  const fog = new T.FogExp2(0xffc996, 0.0055)
  scene.add(keyLight, keyLight.target, hemi)
  scene.fog = fog

  // Subtle high-altitude shadow-only cloud canopy cards that carve dramatic crepuscular
  // sunbreaks through the sky (optional via cloudGaps uniform / toggle).
  const cloudCasterGroup = new T.Group()
  const casterMat = new T.MeshBasicMaterial({
    color: 0xffffff,
    colorWrite: false,
    depthWrite: false,
    transparent: true,
    opacity: 0,
  })
  const cloudGeo = new T.CircleGeometry(1, 10).rotateX(-Math.PI / 2)
  const cloudCards = []
  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2 + (i % 3) * 0.4
    const rad = 28 + ((i * 37) % 135)
    const m = new T.Mesh(cloudGeo, casterMat)
    m.position.set(Math.cos(a) * rad, 132 + (i % 4) * 6, Math.sin(a) * rad)
    m.scale.set(16 + (i % 5) * 6, 1, 12 + ((i * 3) % 5) * 5)
    m.castShadow = true
    cloudCasterGroup.add(m)
    cloudCards.push({ mesh: m, baseX: m.position.x, baseZ: m.position.z })
  }
  scene.add(cloudCasterGroup)

  const dayHemiSky = new T.Color(0xd5ecff)
  const nightHemiSky = new T.Color(0x466ba6)
  const auroraHemiSky = new T.Color(0x36a68c)
  const rainHorizonDay = new T.Color(0x6f7e8e)
  const rainZenithDay = new T.Color(0x3b495c)
  const rainHorizonNight = new T.Color(0x162234)
  const rainZenithNight = new T.Color(0x09111f)
  const dayHemiGround = new T.Color(0x635b49)
  const nightHemiGround = new T.Color(0x212f42)
  const indoorNightGround = new T.Color(0x36313a)
  const tmpRainH = new T.Color()
  const tmpRainZ = new T.Color()
  let indoorProfile = false
  let auroraTintActive = false

  // Smart on-demand shadow-map invalidation: avoids re-rendering the entire world's shadow map
  // 120×/sec when the sun, camera anchor, and drifting clouds haven't moved appreciably!
  const lastShadowSun = new T.Vector3(Infinity, 0, 0)
  let lastAnchorX = Infinity
  let lastAnchorZ = Infinity
  let lastCloudStamp = -10
  let lastCloudVis = false

  function invalidateShadow() {
    keyLight.shadow.needsUpdate = true
    lastShadowSun.set(Infinity, 0, 0)
  }

  // Dynamically switch shadow-map precision between wide outdoor landscapes (±185m)
  // and razor-sharp indoor window/blinds/skylight godrays (±18m = ~2.3cm/texel!).
  function setProfile(isIndoor, worldId = '') {
    indoorProfile = Boolean(isIndoor)
    auroraTintActive = worldId === 'mountain'
    const span = indoorProfile ? 19 : 185
    Object.assign(keyLight.shadow.camera, {
      left: -span,
      right: span,
      top: span,
      bottom: -span,
      near: 1,
      far: indoorProfile ? 130 : 560,
    })
    keyLight.shadow.camera.updateProjectionMatrix()
    keyLight.shadow.bias = indoorProfile ? -0.00028 : -0.0005
    keyLight.shadow.normalBias = indoorProfile ? 0.025 : 0.08
    invalidateShadow()
  }

  function update(hour, anchorPos, t) {
    const idx = Math.max(1, SKY_KEYS.findIndex((row) => row[0] > hour))
    const a = SKY_KEYS[idx - 1]
    const b = SKY_KEYS[idx]
    const k = smooth(hour, a[0], b[0])

    skyHorizon.value.lerpColors(a[1], b[1], k)
    skyZenith.value.lerpColors(a[2], b[2], k)
    cloudColor.value.lerpColors(a[3], b[3], k)
    warmth.value.lerpColors(a[4], b[4], k)

    const dusk = smooth(hour, 17.5, 19.3)
    const predawn = 1 - smooth(hour, 4.9, 6.4)
    night.value = Math.min(1, dusk + predawn)
    daylight.value = Math.max(0.02, 1 - night.value)
    golden.value =
      Math.exp(-((hour - 6.35) ** 2) / 0.85) +
      Math.exp(-((hour - 17.3) ** 2) / 0.95)
    lamps.value = smooth(hour, 17.4, 18.7) + (1 - smooth(hour, 5.5, 6.8))

    // Moody rain overcast sky & atmospheric haze modulation
    const rain = rainAmount.value
    if (rain > 0.005) {
      tmpRainH.lerpColors(rainHorizonDay, rainHorizonNight, night.value)
      tmpRainZ.lerpColors(rainZenithDay, rainZenithNight, night.value)
      skyHorizon.value.lerp(tmpRainH, rain * 0.68)
      skyZenith.value.lerp(tmpRainZ, rain * 0.62)
    }

    // Physically scenic sun arc: rises east-northeast, peaks south-high, sets west-northwest
    // so Dawn & Golden Hour slice low and diagonally across every mountain pass, village, street & window!
    const isDay = hour >= 5.4 && hour <= 18.85
    const phase = isDay
      ? (hour - 5.4) / 13.45
      : ((hour + 5.15) % 24) / 10.55
    const elev = Math.sin(Math.PI * phase)
    const azimuth = (phase - 0.5) * Math.PI * 1.06
    const dirX = Math.sin(azimuth) * (isDay ? 0.92 : -0.75)
    const dirY = Math.max(0.065, elev * (isDay ? 0.88 : 0.34) + 0.045)
    const dirZ = -Math.cos(azimuth) * 0.86 - 0.14
    sun.value.set(dirX, dirY, dirZ).normalize()

    keyLight.color.copy(warmth.value)
    // Balanced chill indoor sunlight: warm golden beams without overexposing midday floors
    const rainDim = 1 - rain * 0.42
    keyLight.intensity =
      lerp(a[5], b[5], k) *
      (indoorProfile ? lerp(1.18, 0.92, daylight.value) : 1) *
      rainDim

    if (indoorProfile) {
      keyLight.target.position.set(0, 3.2, 0)
      keyLight.position.set(0, 3.2, 0).addScaledVector(sun.value, 56)
    } else {
      const ax = anchorPos ? anchorPos.x * 0.35 : 0
      const az = anchorPos ? anchorPos.z * 0.35 : 0
      keyLight.target.position.set(ax, 12, az)
      keyLight.position.set(ax, 12, az).addScaledVector(sun.value, 240)
    }
    keyLight.target.updateMatrixWorld()

    hemi.color.copy(dayHemiSky).lerp(nightHemiSky, night.value)
    // Subtle emerald-teal ambient bounce across mountain snow peaks when Aurora Borealis glows at night!
    const auroraBounce =
      auroraTintActive && !indoorProfile
        ? night.value * auroraEnabled.value * (1 - rain * 0.55)
        : 0
    if (auroraBounce > 0.01) {
      hemi.color.lerp(auroraHemiSky, auroraBounce * 0.45)
    }
    if (indoorProfile) {
      // Chill warm daytime floor bounce + calm readable moonlit indigo night ambient
      hemi.groundColor.setHex(0xa88f72).lerp(indoorNightGround, night.value)
      hemi.intensity = lerp(0.84, 0.46, night.value)
    } else {
      hemi.groundColor.copy(dayHemiGround).lerp(nightHemiGround, night.value)
      hemi.intensity = lerp(1.02, 0.62, night.value) + auroraBounce * 0.16
    }

    fog.color.copy(skyHorizon.value)
    fog.density = indoorProfile
      ? 0.0018 * rayHaze.value
      : lerp(a[6], b[6], k) * rayHaze.value * (1 + rain * 0.85)

    // Drift subtle overhead cloud shadow-casters across outdoor valleys (disabled indoors for clean window shadows)
    const cloudsOn =
      !indoorProfile && cloudGaps.value > 0.05 && daylight.value > 0.12
    cloudCasterGroup.visible = cloudsOn
    if (cloudsOn) {
      const driftX = (t * 2.1) % 320
      for (const c of cloudCards) {
        let x = c.baseX + driftX
        if (x > 160) x -= 320
        c.mesh.position.x = x
      }
    }

    // Trigger shadow map refresh only when sun angle, shadow frustum center, or cloud breaks shift meaningfully
    const sunMoved = sun.value.distanceToSquared(lastShadowSun) > 0.000018
    const axNow = keyLight.target.position.x
    const azNow = keyLight.target.position.z
    const anchorMoved =
      !indoorProfile &&
      (axNow - lastAnchorX) ** 2 + (azNow - lastAnchorZ) ** 2 > 2.25
    const cloudTick =
      cloudsOn !== lastCloudVis || (cloudsOn && Math.abs(t - lastCloudStamp) > 0.38)
    if (sunMoved || anchorMoved || cloudTick) {
      keyLight.shadow.needsUpdate = true
      lastShadowSun.copy(sun.value)
      lastAnchorX = axNow
      lastAnchorZ = azNow
      lastCloudVis = cloudsOn
      lastCloudStamp = t
    }
  }

  return { keyLight, fog, dome, setProfile, invalidateShadow, update }
}
