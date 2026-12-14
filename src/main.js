import * as T from 'three/webgpu'
import {
  clock,
  GODRAY_MODES,
  auroraEnabled,
  fireworksEnabled,
  rainAmount,
  rainState,
} from './config.js'
import { createTimeCycle, formatClock, periodName } from './time.js'
import { createSky } from './sky.js'
import { createRainSystem } from './rain.js'
import { createPostPipeline, createWorldBeams } from './godrays.js'
import { createCameraController } from './camera.js'
import { createBenchmark } from './benchmark.js'
import { buildMountainWorld } from './worlds/mountain.js'
import { buildVillageWorld } from './worlds/village.js'
import { buildCityWorld } from './worlds/city.js'
import { buildHouseWorld } from './worlds/house.js'
import { createUI } from './ui.js'

const scene = new T.Scene()
const camera = new T.PerspectiveCamera(56, innerWidth / innerHeight, 0.25, 900)

const renderer = new T.WebGPURenderer({ antialias: false })
renderer.shadowMap.enabled = true
await renderer.init()
document.body.append(renderer.domElement)

let renderScale = innerWidth * devicePixelRatio >= 1440 ? 0.84 : 1.0
let perfWindows = 0

function resize() {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  // Cap internal render resolution cleanly (~1500x920 max) with adaptive FPS governor
  const maxDpr = Math.min(
    devicePixelRatio,
    1520 / Math.max(1, innerWidth),
    940 / Math.max(1, innerHeight),
    1.35,
  )
  renderer.setPixelRatio(Math.max(0.65, maxDpr * renderScale))
  renderer.setSize(innerWidth, innerHeight)
}
resize()
addEventListener('resize', resize)

// 1) Sky, 24h time cycle (starts in dramatic Golden Hour!), GPU Rain, volumetric God Ray pipeline & 3D World Beams
const time = createTimeCycle(17.22)
const sky = createSky(scene)
const rain = createRainSystem(scene)
const worldBeams = createWorldBeams(scene)
const post = createPostPipeline(renderer, scene, camera, sky.keyLight)

// 2) Lazy-constructed worlds: only build each world & its textures when first visited (3-4x faster startup!)
const worldEntries = [
  { id: 'mountain', label: 'Mountain', build: buildMountainWorld, instance: null },
  { id: 'village', label: 'Village', build: buildVillageWorld, instance: null },
  { id: 'city', label: 'City', build: buildCityWorld, instance: null },
  { id: 'house', label: 'House', build: buildHouseWorld, instance: null },
]

const cameraCtrl = createCameraController(camera, renderer.domElement)
let activeWorld = null

function selectWorld(entryOrId) {
  const id = typeof entryOrId === 'string' ? entryOrId : entryOrId.id
  const entry = worldEntries.find((w) => w.id === id) || worldEntries[0]
  if (!entry.instance) {
    entry.instance = entry.build(scene)
    entry.instance.root.visible = false
    scene.add(entry.instance.root)
  }
  if (activeWorld) activeWorld.root.visible = false
  activeWorld = entry.instance
  activeWorld.root.visible = true
  const indoor = Boolean(activeWorld.isIndoor)
  sky.setProfile(indoor, activeWorld.id)
  rain.setIndoor(indoor)
  worldBeams.setIndoor(indoor)
  post.setIndoor(indoor)
  worldBeams.setAnchors(activeWorld.beamAnchors)
  cameraCtrl.setWorld(activeWorld, true)
  activeWorld.update(0, camera)
  return activeWorld
}

// Optional URL query overrides (e.g. ?world=village&vista=2&hour=22.0&rain=1&aurora=1&fireworks=1)
const params = new URLSearchParams(location.search)
if (params.has('aurora')) {
  auroraEnabled.value = params.get('aurora') === '0' ? 0 : 1
}
if (params.has('fireworks')) {
  fireworksEnabled.value = params.get('fireworks') === '0' ? 0 : 1
}
if (params.has('rain')) {
  const on = params.get('rain') === '1' || params.get('rain') === 'true'
  rainState.enabled = on
  rainAmount.value = on ? 1 : 0
}
selectWorld(params.get('world') || 'mountain')
if (params.has('vista')) {
  cameraCtrl.setVista(Number(params.get('vista')))
  activeWorld.update(0, camera)
}
if (params.has('hour')) {
  time.seek(Number(params.get('hour')))
}
if (params.has('mode')) {
  post.setMode(params.get('mode'))
}

// 3) RDR2-style 60s Cinematic Benchmark across ALL 4 Worlds (15s each: Mountain -> Village -> City -> House)
const BENCHMARK_DURATION = 60
const BENCHMARK_WORLDS = ['mountain', 'village', 'city', 'house']
const benchmark = createBenchmark({ defaultDuration: BENCHMARK_DURATION })
let preBenchWorldId = 'mountain'
let preBenchMode = 'vista'
let benchStageIdx = -1
let skipBenchSample = false

function enterBenchmarkStage(idx) {
  benchStageIdx = idx
  const wId = BENCHMARK_WORLDS[idx]
  selectWorld(wId)
  cameraCtrl.setMode('cinematic')
  cameraCtrl.resetCinematic()
  ui.setActiveWorldUi(wId)
  ui.setBenchmarkStage(`${idx + 1}/${BENCHMARK_WORLDS.length} ${activeWorld.label}`)
  skipBenchSample = true // Skip single scene-switch frame so world build doesn't skew Min FPS
}

function startBenchmark() {
  if (benchmark.isRunning()) return
  preBenchWorldId = activeWorld.id
  preBenchMode = cameraCtrl.getMode()

  const fxList = []
  if (rainState.enabled) fxList.push('Rain')
  if (auroraEnabled.value > 0.5) fxList.push('Aurora')
  if (fireworksEnabled.value > 0.5) fxList.push('Hanabi')
  const backend = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'Fallback'
  const wPx = Math.round(innerWidth * renderer.getPixelRatio())
  const hPx = Math.round(innerHeight * renderer.getPixelRatio())

  ui.setBenchmarkRunning(true, '1/4 Mountain')
  enterBenchmarkStage(0)
  benchmark.start({
    durationSec: BENCHMARK_DURATION,
    context: {
      world: 'All 4 Worlds (60s)',
      backend,
      resolution: `${wPx}×${hPx}`,
      timeLabel: `${formatClock(time.hour)} (${periodName(time.hour)})`,
      rayMode: GODRAY_MODES[post.getMode()]?.label || post.getMode(),
      fxSummary: fxList.length ? `FX: ${fxList.join(' + ')}` : 'Clear Sky',
    },
    onComplete(result) {
      benchStageIdx = -1
      selectWorld(preBenchWorldId)
      cameraCtrl.setMode(preBenchMode)
      ui.setActiveWorldUi(preBenchWorldId)
      ui.showBenchmarkResult(result)
    },
  })
}

function stopBenchmark() {
  if (!benchmark.isRunning()) return
  benchmark.stop()
  benchStageIdx = -1
  selectWorld(preBenchWorldId)
  cameraCtrl.setMode(preBenchMode)
  ui.setActiveWorldUi(preBenchWorldId)
  ui.setBenchmarkRunning(false)
}

const ui = createUI({
  worlds: worldEntries,
  initialWorld: activeWorld,
  time,
  cameraCtrl,
  post,
  onSelectWorld: selectWorld,
  onStartBenchmark: startBenchmark,
  onStopBenchmark: stopBenchmark,
})

// Fade out splash loader
const loader = document.querySelector('#loader')
if (loader) {
  loader.classList.add('done')
  setTimeout(() => loader.remove(), 500)
}

let last = performance.now()
let fpsStamp = last
let benchHudStamp = last
let frames = 0

document.addEventListener('visibilitychange', () => {
  last = fpsStamp = performance.now()
  frames = 0
  perfWindows = 0
})

renderer.setAnimationLoop(() => {
  if (document.hidden) return
  const now = performance.now()
  const rawDt = (now - last) / 1000
  const dt = Math.min(0.05, rawDt)
  last = now

  clock.value += dt
  const hour = time.advance(dt)
  // Smoothly blend rain volume & overcast atmosphere when toggled
  const targetRain = rainState.enabled ? 1 : 0
  rainAmount.value = T.MathUtils.damp(rainAmount.value, targetRain, 4.5, dt)
  if (Math.abs(rainAmount.value - targetRain) < 0.002) rainAmount.value = targetRain

  cameraCtrl.update(dt)
  activeWorld.update(dt, camera)
  sky.update(hour, camera.position, clock.value)
  rain.update()
  worldBeams.update()
  ui.paintClock()
  post.render()

  if (benchmark.isRunning()) {
    if (skipBenchSample) {
      skipBenchSample = false
    } else {
      benchmark.sample(rawDt)
    }
    if (benchmark.isRunning()) {
      const prog = benchmark.getProgress()
      const stageLen = BENCHMARK_DURATION / BENCHMARK_WORLDS.length
      const nextStage = Math.min(
        BENCHMARK_WORLDS.length - 1,
        Math.floor(prog.elapsed / stageLen),
      )
      if (nextStage !== benchStageIdx) {
        enterBenchmarkStage(nextStage)
      }
      if (now - benchHudStamp >= 120) {
        ui.updateBenchmarkHud(prog)
        benchHudStamp = now
      }
    }
  }

  frames++
  if (now - fpsStamp >= 700) {
    const fps = Math.round((frames * 1000) / (now - fpsStamp))
    ui.setFps(
      `${fps} FPS · ${renderer.backend.isWebGPUBackend ? 'WebGPU' : 'Fallback'}`,
    )
    // Pause adaptive resolution scaling during benchmark so FPS readings stay 100% consistent
    if (!benchmark.isRunning() && frames > 2 && ++perfWindows >= 3) {
      const nextScale = T.MathUtils.clamp(
        renderScale + (fps < 52 ? -0.09 : fps > 78 ? 0.05 : 0),
        0.7,
        1.0,
      )
      if (Math.abs(nextScale - renderScale) > 0.005) {
        renderScale = nextScale
        perfWindows = 0
        resize()
      }
    }
    fpsStamp = now
    frames = 0
  }
})
