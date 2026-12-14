import test from 'node:test'
import assert from 'node:assert/strict'
import * as T from 'three/webgpu'
import {
  GODRAY_MODES,
  night,
  lamps,
  auroraEnabled,
  fireworksEnabled,
  rainAmount,
} from '../src/config.js'
import { createTimeCycle, formatClock, periodName } from '../src/time.js'
import { createSky } from '../src/sky.js'
import { createRainSystem } from '../src/rain.js'
import { createWorldBeams } from '../src/godrays.js'
import { createCameraController } from '../src/camera.js'
import { createBenchmark } from '../src/benchmark.js'
import { resolveCollisions, isPointInsideCollider } from '../src/collision.js'
import { buildMountainWorld, getMountainHeight } from '../src/worlds/mountain.js'
import {
  buildVillageWorld,
  getVillageHeight,
  getVillageTerrainHeight,
  SHRINE_Y,
} from '../src/worlds/village.js'
import { buildCityWorld, getCityHeight } from '../src/worlds/city.js'
import { buildHouseWorld } from '../src/worlds/house.js'

test('time cycle advances across 24h, supports timelapse speeds, pause, and real-time', () => {
  const fakeDate = new Date(2026, 11, 14, 17, 30, 0)
  const tc = createTimeCycle(6, { getNow: () => fakeDate })
  assert.equal(formatClock(tc.hour), '06:00')
  assert.equal(periodName(tc.hour), 'Golden Dawn')

  tc.setSpeed('60x')
  tc.advance(6)
  assert.equal(formatClock(tc.hour), '12:00')
  assert.equal(periodName(tc.hour), 'High Daylight')

  tc.paused = true
  tc.advance(10)
  assert.equal(formatClock(tc.hour), '12:00')

  tc.setSpeed('real')
  assert.equal(formatClock(tc.hour), '17:30')
  assert.equal(periodName(tc.hour), 'Golden Hour')
})

test('outdoor worlds (Mountain, Japanese Village, City) build Nanite forests, reflective water, colliders, and clip-free vistas/cinematic paths', () => {
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(56, 16 / 9, 0.25, 900)
  const worlds = [
    buildMountainWorld(scene),
    buildVillageWorld(scene),
    buildCityWorld(scene),
  ]

  for (const w of worlds) {
    assert.ok(w.root.children.length > 0, `${w.id} should contain meshes`)
    assert.ok(w.vistas.length >= 4, `${w.id} should have at least 4 curated vistas`)
    assert.ok(w.cinematicPath.length >= 4, `${w.id} should have cinematic spline points`)
    assert.ok(w.beamAnchors.length >= 5, `${w.id} should define world-space godray anchors`)
    assert.ok(w.naniteForest, `${w.id} should use Nanite-style virtualized tree LOD`)
    assert.ok(w.colliders.length > 0, `${w.id} should register solid obstacle colliders`)

    // Verify Nanite LOD hierarchy reduces geometry monotonically from LOD0 to LOD3
    for (const arch of w.naniteForest.lodTriangles) {
      assert.ok(arch.tris[0] > arch.tris[3], `${w.id}/${arch.id} LOD0 must exceed LOD3 triangles`)
    }

    // Verify every Vista camera stays strictly above ground and outside solid obstacles
    for (const v of w.vistas) {
      const [vx, vy, vz] = v.pos
      const ground = w.getHeight(vx, vz)
      assert.ok(vy > ground + 1.0, `${w.id} vista "${v.name}" must stay above ground`)
      assert.equal(
        isPointInsideCollider(vx, vy, vz, w.colliders, 0.2),
        false,
        `${w.id} vista "${v.name}" must not clip inside an obstacle`,
      )
    }

    // Verify sampled Cinematic spline stays clear of terrain & buildings
    const curve = new T.CatmullRomCurve3(
      w.cinematicPath.map((pt) => new T.Vector3(...pt)),
      true,
      'centripetal',
    )
    for (let i = 0; i < 24; i++) {
      const pt = curve.getPointAt(i / 24)
      assert.ok(
        pt.y > w.getHeight(pt.x, pt.z) + 1.5,
        `${w.id} cinematic sample ${i} must stay above terrain`,
      )
      assert.equal(
        isPointInsideCollider(pt.x, pt.y, pt.z, w.colliders, 0.2),
        false,
        `${w.id} cinematic sample ${i} must not clip inside buildings/obstacles`,
      )
    }

    camera.position.set(...w.vistas[0].pos)
    camera.lookAt(...w.vistas[0].target)
    w.update(1 / 60, camera)
    assert.ok(w.naniteForest.stats.triangles > 0)
  }

  assert.ok(getMountainHeight(-100, -60) > 25)
  assert.ok(getVillageHeight(4, -66) > getVillageHeight(0, -4))
  // Village arched Taiko-bashi bridge: walking at river center rides high over the bridge deck (> 4.0m)
  // while the terrain/riverbed underneath stays deep below water (< 0.5m) with no road underneath!
  const bx = Math.sin(-4 * 0.03) * 10
  const bz = -4 + Math.sin(bx * 0.038) * 8.5
  assert.ok(getVillageHeight(bx, bz) > 4.0, 'Walk mode must ride over the arched Taiko-bashi bridge deck')
  assert.ok(getVillageTerrainHeight(bx, bz) < 0.5, 'Riverbed underneath bridge must stay open and deep')

  // Village Grand High-Staircase Anime Prayer Shrine walkability test: walk cleanly from z=-24 up to summit z=-84!
  const [mtn, vil] = worlds
  const walker = new T.Vector3(0, getVillageHeight(0, -24) + 1.85, -24)
  for (let step = 0; step < 120; step++) {
    walker.z -= 0.5
    const blocked = resolveCollisions(walker, vil.colliders, { radius: 0.45, eyeHeight: 1.85 })
    assert.equal(blocked, false, `Grand Shrine Staircase must stay unobstructed at z=${walker.z.toFixed(1)}`)
    walker.y = getVillageHeight(walker.x, walker.z) + 1.85
  }
  assert.ok(
    Math.abs(walker.y - 1.85 - SHRINE_Y) < 0.2,
    `Climber must reach the Anime Prayer Shrine summit plateau (${SHRINE_Y}m), got ${(walker.y - 1.85).toFixed(2)}m`,
  )
  assert.ok(vil.shrine.stepCount >= 90, 'Grand Shrine staircase should have 90+ distinct stone steps')
  assert.ok(vil.skyLanterns.count >= 80, 'Village should float 80+ nighttime sky lanterns')
  assert.ok(vil.festivalProps.stalls >= 4, 'Village should include Matsuri Yatai stalls')

  // Toggleable Mountain Aurora, Village Hanabi Fireworks, and global Rain FX
  night.value = 1.0
  lamps.value = 1.0
  auroraEnabled.value = 1.0
  fireworksEnabled.value = 1.0
  mtn.update(1 / 60, camera)
  vil.update(1 / 60, camera)
  assert.equal(mtn.aurora.group.visible, true, 'Mountain Aurora should illuminate at night when ON')
  assert.equal(vil.fireworks.group.visible, true, 'Village Hanabi fireworks should run at night when ON')
  assert.equal(vil.skyLanterns.mesh.visible, true, 'Village sky lanterns should glow at night')

  auroraEnabled.value = 0.0
  fireworksEnabled.value = 0.0
  mtn.update(1 / 60, camera)
  vil.update(1 / 60, camera)
  assert.equal(mtn.aurora.group.visible, false, 'Mountain Aurora toggle OFF must disable curtains')
  assert.equal(vil.fireworks.group.visible, false, 'Village Fireworks toggle OFF must disable Hanabi')

  // Restore defaults & verify Rain system toggles cleanly
  auroraEnabled.value = 1.0
  fireworksEnabled.value = 1.0
  const rain = createRainSystem(scene)
  rainAmount.value = 0.0
  rain.update()
  assert.equal(rain.group.visible, false, 'Rain should incur zero draw cost when OFF')
  rainAmount.value = 1.0
  rain.update()
  assert.equal(rain.group.visible, true, 'Rain should activate when ON')
  rainAmount.value = 0.0

  assert.equal(getCityHeight(0, 60), 0)
  assert.ok(getCityHeight(0, 0) < 0)
})

test('Japanese indoor House connects 5 rooms with real Shadow-Mapped occlusion lights, solid furniture collisions, and clip-free shots', () => {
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
  assert.ok(house.colliders.length >= 25, 'House must register walls and furniture colliders')
  assert.ok(house.roomLights.length === 5, 'Each of the 5 rooms has a Shadow-Mapped occlusion SpotLight')
  for (const rl of house.roomLights) {
    assert.equal(rl.spot.castShadow, true, 'Interior room light must cast real shadow-mapped occlusion')
  }

  // Every Vista & Cinematic shot start/end stays completely clear of walls and furniture
  for (const v of house.vistas) {
    assert.equal(
      isPointInsideCollider(v.pos[0], v.pos[1], v.pos[2], house.colliders, 0.15),
      false,
      `House vista "${v.name}" must not clip inside walls/furniture`,
    )
  }
  for (const [idx, shot] of house.cinematicShots.entries()) {
    for (const pt of [shot.fromPos, shot.toPos]) {
      assert.equal(
        isPointInsideCollider(pt[0], pt[1], pt[2], house.colliders, 0.15),
        false,
        `House cinematic shot ${idx} must not clip inside walls/furniture`,
      )
    }
  }

  // End-to-end Walk simulation up ALL 3 staircases into the open center of every upper floor!
  const walkUpStairs = (x, startFloorY, expectedEndFloorY) => {
    const p = new T.Vector3(x, startFloorY + 1.62, 5.8)
    for (let step = 0; step < 65; step++) {
      p.z -= 0.09
      const blocked = resolveCollisions(p, house.colliders, { radius: 0.36, eyeHeight: 1.62 })
      house.clampWalk(p)
      const gY = house.getHeight(p.x, p.z, p.y - 1.62)
      p.y = gY + 1.62
      assert.equal(blocked, false, `Staircase at x=${x} should not block player at z=${p.z.toFixed(2)}`)
    }
    assert.ok(p.z < 0.5, `Player should step cleanly out into the upper room (z=${p.z.toFixed(2)})`)
    assert.ok(
      Math.abs(p.y - 1.62 - expectedEndFloorY) < 0.05,
      `Player should land on floor ${expectedEndFloorY}, got ${(p.y - 1.62).toFixed(2)}`,
    )
  }
  walkUpStairs(-8.5, -3.4, 0.0)  // Basement -> Living Room
  walkUpStairs(1.3, 0.0, 3.6)    // Living Room -> Bedroom
  walkUpStairs(-8.5, 3.6, 7.0)   // Bedroom -> Attic

  // Partition wall blocks walking through solid wall at z=0, while doorway at z=4.1 stays passable
  const wallHit = new T.Vector3(2.9, 1.62, 0)
  assert.equal(resolveCollisions(wallHit, house.colliders, { radius: 0.36, eyeHeight: 1.62 }), true)
  assert.ok(wallHit.x < 2.6)

  const doorway = new T.Vector3(3.0, 1.62, 4.1)
  assert.equal(resolveCollisions(doorway, house.colliders, { radius: 0.36, eyeHeight: 1.62 }), false)

  // Furniture obstacle collision: walking into Living Room chabudai table (-3.2, -1.2) or Onsen tub (7.5, -2.4) is blocked!
  const tableHit = new T.Vector3(-3.2, 1.62, -1.2)
  assert.equal(resolveCollisions(tableHit, house.colliders, { radius: 0.36, eyeHeight: 1.62 }), true)
  const tubHit = new T.Vector3(7.5, 1.62, -2.4)
  assert.equal(resolveCollisions(tubHit, house.colliders, { radius: 0.36, eyeHeight: 1.62 }), true)

  // Active-floor occlusion lighting hides distant floors' SpotLights so zero light bleeds across floors
  sky.setProfile(true)
  assert.ok(sky.keyLight.shadow.camera.right < 30)
  beams.setIndoor(true)
  beams.setAnchors(house.beamAnchors)

  const camera = new T.PerspectiveCamera(56, 16 / 9, 0.25, 900)
  const ctrl = createCameraController(camera, null)
  ctrl.setWorld(house, true)
  house.update(1 / 60, camera) // Camera on Ground Floor
  const activeCount = house.roomLights.filter((rl) => rl.spot.visible).length
  assert.equal(activeCount, 2, 'Only Ground Floor rooms (Living Room + Bathroom) should illuminate on Ground Floor')

  for (const mode of ['vista', 'cinematic', 'walk']) {
    assert.equal(ctrl.setMode(mode), mode)
    ctrl.update(1 / 60)
    assert.ok(Number.isFinite(camera.position.x) && Number.isFinite(camera.position.y))
  }
  sky.update(22.5, camera.position, 1.0) // Nighttime chill balance check
  beams.update()

  assert.equal(GODRAY_MODES.world.povWeight, 0)
  assert.equal(GODRAY_MODES.pov.povWeight, 1)
})

test('RDR2-style 60s benchmark skips warmup, tracks AVG/MIN/MAX/1% Low FPS, and fires completion summary', () => {
  const bench = createBenchmark({ defaultDuration: 60 })
  let finished = null
  bench.start({
    durationSec: 60,
    context: { world: 'Village' },
    onComplete: (res) => {
      finished = res
    },
  })
  assert.equal(bench.isRunning(), true)

  // Warmup spike (first 0.5s) must NOT pollute Min FPS
  bench.sample(0.2)
  bench.sample(0.2)
  bench.sample(0.1)
  assert.equal(bench.getProgress().warmingUp, true)

  // Feed 60s of mixed frame rates: 50 FPS (20ms), 100 FPS (10ms), 125 FPS (8ms)
  const pattern = [1 / 50, 1 / 100, 1 / 125, 1 / 100, 1 / 100]
  let idx = 0
  while (bench.isRunning()) {
    bench.sample(pattern[idx++ % pattern.length])
  }

  assert.ok(finished, 'Benchmark must emit final summary after 60 seconds')
  assert.equal(finished.meta.world, 'Village')
  assert.ok(finished.minFps >= 49 && finished.minFps <= 51, `Expected Min ~50 FPS, got ${finished.minFps}`)
  assert.ok(finished.maxFps >= 124 && finished.maxFps <= 126, `Expected Max ~125 FPS, got ${finished.maxFps}`)
  assert.ok(finished.avgFps > finished.minFps && finished.avgFps < finished.maxFps)
  assert.ok(finished.low1Fps >= 49 && finished.low1Fps <= finished.avgFps)
  assert.ok(finished.frames > 3000)
})
