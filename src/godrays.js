import * as T from 'three/webgpu'
import { godrays } from 'three/addons/tsl/display/GodraysNode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { ao } from 'three/addons/tsl/display/GTAONode.js'
import {
  pass,
  uv,
  screenUV,
  screenSize,
  uniform,
  float,
  vec2,
  vec3,
  vec4,
  positionWorld,
  normalWorld,
  cameraPosition,
  smoothstep,
  mx_noise_float,
  mix,
  color,
} from 'three/tsl'
import {
  clock,
  sun,
  daylight,
  night,
  golden,
  warmth,
  skyHorizon,
  rayIntensity,
  rayHaze,
  rayReach,
  rayPovWeight,
  rayWorldBeams,
  GODRAY_MODES,
} from './config.js'

// 3D World-Space Volumetric Crepuscular Shafts anchored to distant passes, canyons & clearings.
// Remains visibly lit in 3D space even from distant overlooks or angles facing away from the sun!
export function createWorldBeams(scene) {
  const root = new T.Group()
  scene.add(root)
  const indoorBeam = uniform(0)

  const beamMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
  })

  const bu = uv()
  const bw = positionWorld
  const toCam = cameraPosition.sub(bw)
  const dist = toCam.length().max(0.001)
  const viewDir = toCam.div(dist)

  // Soft grazing fade so crossed sheets appear completely volumetric from any viewing angle
  const facingFade = normalWorld.dot(viewDir).abs().pow(0.85)
  const edgeX = smoothstep(0, 0.42, bu.x).mul(smoothstep(1, 0.58, bu.x))
  const edgeY = smoothstep(0, 0.28, bu.y).mul(smoothstep(1, 0.72, bu.y))
  const nearFade = mix(
    smoothstep(5, 16, dist),
    smoothstep(0.65, 2.2, dist),
    indoorBeam,
  )
  const farFade = mix(
    smoothstep(430, 120, dist),
    smoothstep(34, 14, dist),
    indoorBeam,
  )

  // Shimmering internal dust & cloud-slit ray striations moving slowly with atmospheric drift
  const slit1 = mx_noise_float(
    vec3(bu.x.mul(6.5).add(bw.x.mul(0.025)), bu.y.mul(1.2), clock.mul(0.06)),
  )
  const slit2 = mx_noise_float(
    vec3(bu.x.mul(14).sub(bw.z.mul(0.03)), bu.y.mul(2.1).add(clock.mul(0.03)), float(3.4)),
  )
  const striations = smoothstep(-0.18, 0.66, slit1.mul(0.65).add(slit2.mul(0.45)))
    .pow(1.9)
    .mul(0.84)
    .add(0.16)

  // Subtle boost when looking toward the sun, while still brightly visible from sideways/behind!
  const sideBoost = viewDir
    .negate()
    .dot(sun)
    .mul(0.5)
    .add(0.5)
    .pow(1.4)
    .mul(0.48)
    .add(0.65)

  const solarTone = mix(warmth, color(0xffe7b8), 0.35)
  const beamColor = mix(solarTone, color(0x9bc4ff), night.mul(0.85))
  const timePower = daylight
    .mul(golden.mul(0.55).add(0.65))
    .add(night.mul(0.16))

  const alpha = edgeX
    .mul(edgeY)
    .mul(facingFade)
    .mul(nearFade)
    .mul(farFade)
    .mul(striations)
    .mul(sideBoost)
    .mul(timePower)
    .mul(rayWorldBeams)
    .mul(rayIntensity)
    .mul(rayHaze.mul(0.55).add(0.45))
    .mul(mix(float(0.115), float(0.135), indoorBeam))

  beamMat.colorNode = beamColor.mul(alpha)
  beamMat.opacityNode = alpha.clamp(0, 0.85)

  const unitPlane = new T.PlaneGeometry(1, 1, 1, 1)
  const pivots = []
  const yAxis = new T.Vector3(0, 1, 0)
  const q = new T.Quaternion()
  const customDir = new T.Vector3()

  function setIndoor(isIndoor) {
    indoorBeam.value = isIndoor ? 1 : 0
  }

  function setAnchors(anchors = []) {
    while (root.children.length) root.remove(root.children[0])
    pivots.length = 0
    for (const a of anchors) {
      const pivot = new T.Group()
      pivot.position.set(a.x, a.y, a.z)
      pivot.userData.fixedDir = a.dir || null
      const width = a.width || 16
      const length = a.length || 120
      const strength = a.strength ?? 1
      // Crossed trio at 0°/60°/120° gives silky cylindrical volumetric shafts from every azimuth
      for (let k = 0; k < 3; k++) {
        const mesh = new T.Mesh(unitPlane, beamMat)
        mesh.scale.set(width, length * strength, 1)
        mesh.rotation.y = (k * Math.PI) / 3
        mesh.renderOrder = 6
        mesh.frustumCulled = false
        pivot.add(mesh)
      }
      root.add(pivot)
      pivots.push(pivot)
    }
  }

  function update() {
    root.visible = rayWorldBeams.value > 0.01 && rayIntensity.value > 0.01
    if (!root.visible) return
    q.setFromUnitVectors(yAxis, sun.value)
    for (const p of pivots) {
      if (p.userData.fixedDir) {
        // Blend between window inward direction & live sun elevation so indoor shafts track sun naturally!
        const [fx, fy, fz] = p.userData.fixedDir
        customDir
          .set(
            fx * 0.55 + sun.value.x * 0.45,
            Math.max(0.18, fy * 0.45 + sun.value.y * 0.55),
            fz * 0.55 + sun.value.z * 0.45,
          )
          .normalize()
        p.quaternion.setFromUnitVectors(yAxis, customDir)
      } else {
        p.quaternion.copy(q)
      }
    }
  }

  return { setAnchors, setIndoor, update }
}

// Main WebGPU Post-Processing Pipeline:
// True 3D Shadow-Volume GodraysNode + 9-Tap Blur + 3-Mode Phase Function + Aerial Haze + Bloom.
export function createPostPipeline(renderer, scene, camera, keyLight) {
  const pipeline = new T.RenderPipeline(renderer)
  const scenePass = pass(scene, camera)
  const colorTex = scenePass.getTextureNode()
  const depthTex = scenePass.getTextureNode('depth')
  const viewZ = scenePass.getViewZNode().negate()

  const glow = bloom(colorTex, 0.12, 0.38, 1.32)

  // Ground-Truth Ambient Occlusion (GTAO) — wired ONLY into indoorOutput so outdoor worlds pay 0.00ms!
  const aoPass = ao(depthTex, null, camera)
  aoPass.resolutionScale = 0.36
  aoPass.samples.value = 6
  aoPass.radius.value = 0.48
  aoPass.scale.value = 1.05
  aoPass.thickness.value = 1.2
  const aoTex = aoPass.getTextureNode()

  // Real 3D shadow-map volumetric raymarching (24 steps @ 0.38 scale + smooth 5-tap blur = crisp & fast)
  const volume = godrays(depthTex, camera, keyLight)
  volume.resolutionScale = 0.38
  volume.raymarchSteps.value = 24
  volume.density.value = 1.45
  volume.maxDensity.value = 0.92
  volume.distanceAttenuation.value = 0.42
  const rayTex = volume.getTextureNode()

  // Fast 5-tap rotated Gaussian blur eliminates raymarching jitter with 44% fewer texture fetches
  const stride = vec2(2.7).div(screenSize)
  const rayEnergy = rayTex.r
    .mul(4)
    .add(rayTex.sample(screenUV.add(stride.mul(vec2(1, 1)))).r.mul(2))
    .add(rayTex.sample(screenUV.add(stride.mul(vec2(-1, 1)))).r.mul(2))
    .add(rayTex.sample(screenUV.add(stride.mul(vec2(1, -1)))).r.mul(2))
    .add(rayTex.sample(screenUV.add(stride.mul(vec2(-1, -1)))).r.mul(2))
    .div(12)

  const sunScreen = uniform(new T.Vector2(0.5, 0.5))
  const povFactor = uniform(1)
  const indoorUniform = uniform(0)
  const aspect = vec2(screenSize.x.div(screenSize.y), 1)
  const toSunUV = sunScreen.sub(screenUV).mul(aspect)
  const sunHalo = toSunUV.dot(toSunUV).mul(-2.4).exp()
  const wideHalo = toSunUV.dot(toSunUV).mul(-0.55).exp()

  // Mode-adaptive scattering phase:
  // - POV Only (rayPovWeight = 1): blaze toward sun, quiet looking away
  // - Wide 360° (rayPovWeight = 0.16): volumetric rays stay visible sideways & around
  // - World-Wide (rayPovWeight = 0): full-strength near & far volumetric shadow beams everywhere!
  const omniPhase = float(0.74).add(wideHalo.mul(0.24)).add(sunHalo.mul(0.32))
  const povPhase = povFactor.mul(sunHalo.mul(0.84).add(0.16))
  const phase = mix(omniPhase, povPhase, rayPovWeight)

  // Distance atmospheric path + crisp contrast curve so shadowed pockets stay deep while shafts glow
  const sculptedRay = rayEnergy.max(0).pow(mix(float(1.48), float(1.32), indoorUniform))
  const farAir = smoothstep(22, 260, viewZ)
    .mul(rayReach)
    .mul(0.13)
    .mul(indoorUniform.oneMinus())
  const rayColor = mix(warmth, color(0xffe6b8), 0.24)
  const timeMult = daylight
    .mul(golden.mul(0.52).add(0.65))
    .add(night.mul(0.16))
  const volumetricRays = rayColor
    .mul(
      sculptedRay
        .mul(mix(float(1.12), float(1.42), indoorUniform))
        .add(farAir.mul(sculptedRay.mul(0.95).add(0.03))),
    )
    .mul(phase)
    .mul(timeMult)
    .mul(rayIntensity)
    .mul(rayHaze.mul(0.55).add(0.45))

  // Soft atmospheric horizon haze & golden Mie backlight on distant terrain (off indoors)
  const lowHorizon = smoothstep(0.05, 0.72, screenUV.y)
  const aerialFactor = smoothstep(55, 380, viewZ)
    .mul(lowHorizon.mul(0.72).add(0.28))
    .mul(rayHaze.mul(0.15))
    .mul(indoorUniform.oneMinus())
    .clamp(0, 0.38)
  const aerialTint = skyHorizon.add(
    warmth.mul(sunHalo).mul(daylight).mul(0.26),
  )

  const buildFinalNode = (rgbNode) => {
    const combined = rgbNode.add(glow.rgb).add(volumetricRays).max(0)
    const vig = float(1).sub(
      screenUV.sub(0.5).length().pow(2).mul(mix(float(0.38), float(0.26), indoorUniform)),
    )
    const x = combined.mul(mix(float(0.92), float(0.98), indoorUniform))
    const filmic = x
      .mul(x.mul(2.51).add(0.03))
      .div(x.mul(x.mul(2.43).add(0.59)).add(0.14))
      .clamp(0, 1)
    return vec4(filmic.mul(vig), 1)
  }

  // Separate outdoor (zero GTAO GPU cost) and indoor (with GTAO contact shadows) output graphs!
  const outdoorOutput = buildFinalNode(mix(colorTex.rgb, aerialTint, aerialFactor))
  const indoorOutput = buildFinalNode(colorTex.rgb.mul(aoTex.r.clamp(0.45, 1.0).mul(0.75).add(0.25)))
  pipeline.outputNode = outdoorOutput

  const projected = new T.Vector3()
  const camFwd = new T.Vector3()
  let activeMode = 'world'
  let indoorMode = false

  function setMode(modeKey) {
    if (!GODRAY_MODES[modeKey]) return activeMode
    activeMode = modeKey
    const cfg = GODRAY_MODES[modeKey]
    rayPovWeight.value = cfg.povWeight
    rayWorldBeams.value = cfg.worldBeams
    return activeMode
  }
  setMode('world')

  function setIndoor(isIndoor) {
    const next = Boolean(isIndoor)
    indoorUniform.value = next ? 1 : 0
    if (next !== indoorMode) {
      indoorMode = next
      pipeline.outputNode = indoorMode ? indoorOutput : outdoorOutput
      pipeline.needsUpdate = true
    }
  }

  function render() {
    const cfg = GODRAY_MODES[activeMode]
    if (indoorMode) {
      // High-density close-range volumetric shafts through window blinds, skylights & cellar bars
      volume.density.value =
        2.35 * cfg.densityScale * (0.45 + 0.55 * rayHaze.value)
      volume.maxDensity.value = Math.min(0.96, cfg.maxDensity + 0.08)
      volume.distanceAttenuation.value = 1.65 / Math.max(0.5, rayReach.value)
    } else {
      volume.density.value =
        1.32 * cfg.densityScale * (0.45 + 0.55 * rayHaze.value)
      volume.maxDensity.value = cfg.maxDensity
      volume.distanceAttenuation.value =
        cfg.attenScale / Math.max(0.35, rayReach.value)
    }

    camera.updateMatrixWorld()
    projected
      .copy(sun.value)
      .multiplyScalar(360)
      .add(camera.position)
      .project(camera)
    sunScreen.value
      .set(0.5 + projected.x * 0.5, 0.5 - projected.y * 0.5)
      .clampScalar(-0.8, 1.8)
    const facing = camera.getWorldDirection(camFwd).dot(sun.value)
    povFactor.value = T.MathUtils.smoothstep(facing, 0.08, 0.72)

    pipeline.render()
  }

  return {
    render,
    setMode,
    setRenderScale(scale) {
      // Preserve the full march on faster devices and during normal-quality playback.
      volume.raymarchSteps.value = scale < 0.78 ? 16 : 24
    },
    setIndoor,
    getMode: () => activeMode,
  }
}
