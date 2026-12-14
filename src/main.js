import * as T from 'three/webgpu'
import { clock } from './config.js'
import { createTimeCycle } from './time.js'
import { createSky } from './sky.js'
import { createPostPipeline, createWorldBeams } from './godrays.js'
import { createCameraController } from './camera.js'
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

function resize() {
  camera.aspect = innerWidth / innerHeight
  camera.updateProjectionMatrix()
  renderer.setPixelRatio(Math.min(devicePixelRatio, 1.5))
  renderer.setSize(innerWidth, innerHeight)
}
resize()
addEventListener('resize', resize)

// 1) Sky, 24h time cycle (starts in dramatic Golden Hour!), volumetric God Ray pipeline & 3D World Beams
const time = createTimeCycle(17.22)
const sky = createSky(scene)
const worldBeams = createWorldBeams(scene)
const post = createPostPipeline(renderer, scene, camera, sky.keyLight)

// 2) Build all 4 realistic worlds (Mountain, Village, City, Indoor House) and toggle visibility cleanly
const worlds = [
  buildMountainWorld(scene),
  buildVillageWorld(scene),
  buildCityWorld(scene),
  buildHouseWorld(scene),
]
for (const w of worlds) {
  w.root.visible = false
  scene.add(w.root)
}

const cameraCtrl = createCameraController(camera, renderer.domElement)
let activeWorld = null

function selectWorld(world) {
  if (activeWorld) activeWorld.root.visible = false
  activeWorld = world
  activeWorld.root.visible = true
  const indoor = Boolean(activeWorld.isIndoor)
  sky.setProfile(indoor)
  worldBeams.setIndoor(indoor)
  post.setIndoor(indoor)
  worldBeams.setAnchors(activeWorld.beamAnchors)
  cameraCtrl.setWorld(activeWorld, true)
  activeWorld.update(0, camera)
}
selectWorld(worlds[0])

// Optional URL query overrides for quick testing (e.g. ?world=house&vista=3&hour=17.4&mode=world)
const params = new URLSearchParams(location.search)
if (params.has('world')) {
  const match = worlds.find((w) => w.id === params.get('world'))
  if (match) selectWorld(match)
}
if (params.has('vista')) {
  cameraCtrl.setVista(Number(params.get('vista')))
}
if (params.has('hour')) {
  time.seek(Number(params.get('hour')))
}
if (params.has('mode')) {
  post.setMode(params.get('mode'))
}

// 3) Director UI
const ui = createUI({
  worlds,
  initialWorld: activeWorld,
  time,
  cameraCtrl,
  post,
  onSelectWorld: selectWorld,
})

// Fade out splash loader
const loader = document.querySelector('#loader')
if (loader) {
  loader.classList.add('done')
  setTimeout(() => loader.remove(), 500)
}

let last = performance.now()
let fpsStamp = last
let frames = 0

document.addEventListener('visibilitychange', () => {
  last = fpsStamp = performance.now()
  frames = 0
})

renderer.setAnimationLoop(() => {
  if (document.hidden) return
  const now = performance.now()
  const dt = Math.min(0.05, (now - last) / 1000)
  last = now

  clock.value += dt
  const hour = time.advance(dt)
  cameraCtrl.update(dt)
  activeWorld.update(dt, camera)
  sky.update(hour, camera.position, clock.value)
  worldBeams.update()
  ui.paintClock()
  post.render()

  frames++
  if (now - fpsStamp >= 600) {
    const fps = Math.round((frames * 1000) / (now - fpsStamp))
    ui.setFps(
      `${fps} FPS · ${renderer.backend.isWebGPUBackend ? 'WebGPU' : 'Fallback'}`,
    )
    fpsStamp = now
    frames = 0
  }
})
