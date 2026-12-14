import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import { GODRAY_MODES } from '../src/config.js'
import { createTimeCycle, formatClock, periodName } from '../src/time.js'
import { createSky } from '../src/sky.js'
import { createWorldBeams } from '../src/godrays.js'
import { createCameraController } from '../src/camera.js'
import { buildMountainWorld, getMountainHeight } from '../src/worlds/mountain.js'
import { buildVillageWorld, getVillageHeight } from '../src/worlds/village.js'
import { buildCityWorld, getCityHeight } from '../src/worlds/city.js'
import { buildHouseWorld } from '../src/worlds/house.js'

test('time cycle advances across 24h, supports timelapse speeds, pause, and real-time', () => {
  const fakeDate = new Date(2026, 11, 14, 17, 30, 0)
  const tc = createTimeCycle(6, { getNow: () => fakeDate })
  assert.equal(formatClock(tc.hour), '06:00')
  assert.equal(periodName(tc.hour), 'Golden Dawn')

  tc.setSpeed('60x')
  tc.advance(6) // 6s at 60x = 6 hours
  assert.equal(formatClock(tc.hour), '12:00')
  assert.equal(periodName(tc.hour), 'High Daylight')

  tc.paused = true
  tc.advance(10)
  assert.equal(formatClock(tc.hour), '12:00')

  tc.setSpeed('real')
  assert.equal(formatClock(tc.hour), '17:30')
  assert.equal(periodName(tc.hour), 'Golden Hour')
})

test('all three worlds construct cleanly with walkable terrain, 4 vistas, cinematic path and world beams', () => {
  const scene = new T.Scene()
  const worlds = [
    buildMountainWorld(scene),
    buildVillageWorld(scene),
    buildCityWorld(scene),
  ]

  for (const w of worlds) {
    assert.ok(w.root.children.length > 0, `${w.id} should contain meshes`)
    assert.equal(w.vistas.length, 4, `${w.id} should have 4 curated vistas`)
    assert.ok(w.cinematicPath.length >= 4, `${w.id} should have cinematic spline points`)
    assert.ok(w.beamAnchors.length >= 5, `${w.id} should define world-space godray anchors`)
    assert.ok(Number.isFinite(w.getHeight(w.spawn[0], w.spawn[2])))
  }

  // Mountain peaks are tall while valley floor dips near water
  assert.ok(getMountainHeight(-100, -60) > 25)
  assert.ok(getMountainHeight(0, 0) < 10)
  // Village has elevated hills and brook depression
  assert.ok(getVillageHeight(120, 0) > getVillageHeight(0, -6))
  // City downtown street is flat while central pond dips slightly
  assert.equal(getCityHeight(0, 60), 0)
  assert.ok(getCityHeight(0, 0) < 0)
})

test('sky, 3D world beams, and 3-mode camera controller update cleanly without errors', () => {
  const scene = new T.Scene()
  const sky = createSky(scene)
  const beams = createWorldBeams(scene)
  const mountain = buildMountainWorld(scene)
  beams.setAnchors(mountain.beamAnchors)

  const camera = new T.PerspectiveCamera(56, 16 / 9, 0.25, 900)
  const ctrl = createCameraController(camera, null)
  ctrl.setWorld(mountain, true)

  for (const mode of ['vista', 'cinematic', 'walk']) {
    assert.equal(ctrl.setMode(mode), mode)
    ctrl.update(1 / 60)
    assert.ok(Number.isFinite(camera.position.x) && Number.isFinite(camera.position.y))
  }

  sky.update(17.3, camera.position, 1.0)
  beams.update()

  // Verify all 3 God Ray modes exist with distinct POV vs World-Wide weights
  assert.equal(GODRAY_MODES.world.povWeight, 0)
  assert.equal(GODRAY_MODES.world.worldBeams, 1)
  assert.equal(GODRAY_MODES.pov.povWeight, 1)
  assert.equal(GODRAY_MODES.pov.worldBeams, 0)
  assert.ok(GODRAY_MODES.omni.povWeight < 0.3 && GODRAY_MODES.omni.worldBeams > 0)
})

test('indoor house world connects Living Room, Bedroom, Bathroom, Attic, and Basement in one walkable building', () => {
  const scene = new T.Scene()
  const sky = createSky(scene)
  const beams = createWorldBeams(scene)
  const house = buildHouseWorld(scene)

  assert.equal(house.isIndoor, true)
  assert.deepEqual(
    house.vistas.map((v) => v.name),
    ['Living Room', 'Bedroom', 'Bathroom', 'Attic', 'Basement'],
  )
  assert.equal(house.cinematicShots.length, 5)
  assert.ok(house.beamAnchors.length >= 8)

  // Multi-story stairs smoothly connect Basement (-3.4) -> Ground (0) -> Bedroom (3.6) -> Attic (7.0)
  assert.ok(house.getHeight(-8.5, 4.2, -1.7) > -3.4 && house.getHeight(-8.5, 4.2, -1.7) < 0)
  assert.ok(house.getHeight(1.3, 4.2, 1.5) > 0 && house.getHeight(1.3, 4.2, 1.5) < 3.6)
  assert.ok(house.getHeight(-8.5, 4.2, 5.2) > 3.6 && house.getHeight(-8.5, 4.2, 5.2) < 7.0)

  // Partition wall blocks walking through solid wall at z=0, but allows doorway pass at z=4.1
  const blocked = new T.Vector3(2.9, 1.62, 0)
  house.clampWalk(blocked, new T.Vector3(2.4, 1.62, 0))
  assert.ok(blocked.x < 2.7)

  const doorway = new T.Vector3(3.0, 1.62, 4.1)
  house.clampWalk(doorway, new T.Vector3(2.4, 1.62, 4.1))
  assert.equal(doorway.x, 3.0)

  // Indoor sky profile tightens shadow frustum & camera cycles cleanly through all room shots
  sky.setProfile(true)
  assert.ok(sky.keyLight.shadow.camera.right < 30)
  beams.setIndoor(true)
  beams.setAnchors(house.beamAnchors)

  const camera = new T.PerspectiveCamera(56, 16 / 9, 0.25, 900)
  const ctrl = createCameraController(camera, null)
  ctrl.setWorld(house, true)
  for (const mode of ['vista', 'cinematic', 'walk']) {
    assert.equal(ctrl.setMode(mode), mode)
    ctrl.update(1 / 60)
    assert.ok(Number.isFinite(camera.position.x) && Number.isFinite(camera.position.y))
  }
  house.update(1 / 60)
  sky.update(17.25, camera.position, 1.0)
  beams.update()
})
