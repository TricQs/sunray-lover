import * as T from 'three/webgpu'
import { resolveCollisions } from './collision.js'

export const CAMERA_MODES = ['vista', 'cinematic', 'walk']

export function createCameraController(camera, domElement) {
  let world = null
  let mode = 'vista'
  let vistaIndex = 0
  let cineT = 0
  let cinePosCurve = null
  let cineLookCurve = null
  let cineShotIndex = 0
  let cineShotElapsed = 0

  // Smooth Vista target state + free look offset so user can pan/tilt from any preset
  const desiredPos = new T.Vector3()
  const desiredLook = new T.Vector3()
  const currentLook = new T.Vector3()
  const prevWalkPos = new T.Vector3()
  let vistaYawOffset = 0
  let vistaPitchOffset = 0

  // First-person Walk state
  const walkPos = new T.Vector3(0, 4, 40)
  let walkVy = 0
  let walkYaw = 0
  let walkPitch = -0.05
  let bobPhase = 0
  let grounded = true

  const keys = new Set()
  const touchMove = { x: 0, y: 0, sprint: false, jump: false }
  let dragging = false
  let dragPointerId = null
  let lastX = 0
  let lastY = 0

  if (typeof window !== 'undefined') {
    window.addEventListener('keydown', (e) => {
      if (e.target?.matches?.('input,button,select') && e.key.startsWith('Arrow'))
        return
      keys.add(e.code)
    })
    window.addEventListener('keyup', (e) => keys.delete(e.code))
    window.addEventListener('blur', () => {
      keys.clear()
      dragging = false
      dragPointerId = null
      touchMove.x = touchMove.y = 0
      touchMove.sprint = false
    })
  }

  if (domElement) {
    domElement.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return
      dragging = true
      dragPointerId = e.pointerId
      lastX = e.clientX
      lastY = e.clientY
      domElement.setPointerCapture?.(e.pointerId)
    })
    domElement.addEventListener('pointermove', (e) => {
      if (!dragging || e.pointerId !== dragPointerId) return
      const dx = e.clientX - lastX
      const dy = e.clientY - lastY
      lastX = e.clientX
      lastY = e.clientY
      const sens = e.pointerType === 'touch' ? 0.0042 : 0.0032
      if (mode === 'walk') {
        walkYaw -= dx * sens
        walkPitch = T.MathUtils.clamp(walkPitch - dy * sens, -1.2, 1.25)
      } else if (mode === 'vista') {
        vistaYawOffset -= dx * sens
        vistaPitchOffset = T.MathUtils.clamp(
          vistaPitchOffset - dy * sens,
          -0.65,
          0.75,
        )
      }
    })
    const stopDrag = (e) => {
      if (e.pointerId !== dragPointerId) return
      dragging = false
      dragPointerId = null
    }
    domElement.addEventListener('pointerup', stopDrag)
    domElement.addEventListener('pointercancel', stopDrag)
  }

  function applyVista(index, snap = false) {
    if (!world || !world.vistas.length) return
    vistaIndex = ((index % world.vistas.length) + world.vistas.length) % world.vistas.length
    const v = world.vistas[vistaIndex]
    desiredPos.set(...v.pos)
    desiredLook.set(...v.target)
    vistaYawOffset = 0
    vistaPitchOffset = 0
    // Indoors (or large multi-floor jumps): cut cleanly into the destination room so camera
    // never flies through solid walls or floor slabs, then apply a gentle 0.35m settle!
    const distJump = camera.position.distanceTo(desiredPos)
    const shouldCut = snap || world.isIndoor || distJump > 55
    if (shouldCut) {
      if (!snap && world.isIndoor) {
        tmpDir.copy(desiredPos).sub(desiredLook).normalize()
        camera.position.copy(desiredPos).addScaledVector(tmpDir, 0.25)
      } else {
        camera.position.copy(desiredPos)
      }
      currentLook.copy(desiredLook)
      camera.lookAt(currentLook)
    }
  }

  function setWorld(nextWorld, snap = true) {
    world = nextWorld
    cineShotIndex = 0
    cineShotElapsed = 0
    if (world.cinematicPath?.length) {
      cinePosCurve = new T.CatmullRomCurve3(
        world.cinematicPath.map((pt) => new T.Vector3(...pt)),
        true,
        'centripetal',
      )
      cineLookCurve = new T.CatmullRomCurve3(
        world.cinematicLook.map((pt) => new T.Vector3(...pt)),
        true,
        'centripetal',
      )
    } else {
      cinePosCurve = null
      cineLookCurve = null
    }
    cineT = 0
    walkPos.set(...world.spawn)
    walkYaw = world.spawnYaw || 0
    walkPitch = 0.04
    walkVy = 0
    applyVista(0, snap && mode === 'vista')
    if (snap && mode === 'walk') {
      camera.position.copy(walkPos)
    }
    if (snap && mode === 'cinematic') {
      if (world.cinematicShots?.length) {
        const s0 = world.cinematicShots[0]
        camera.position.set(...s0.fromPos)
        currentLook.set(...s0.fromLook)
        camera.lookAt(currentLook)
      } else if (cinePosCurve) {
        camera.position.copy(cinePosCurve.getPointAt(0))
        currentLook.copy(cineLookCurve.getPointAt(0))
        camera.lookAt(currentLook)
      }
    }
  }

  function setMode(nextMode) {
    if (!CAMERA_MODES.includes(nextMode)) return mode
    if (nextMode === 'walk' && mode !== 'walk' && world) {
      const eyeH = world.eyeHeight ?? 1.85
      const minG = world.minGroundY ?? 0.35
      const b = world.walkBounds || { minX: -130, maxX: 130, minZ: -130, maxZ: 130 }
      const gx = T.MathUtils.clamp(camera.position.x, b.minX, b.maxX)
      const gz = T.MathUtils.clamp(camera.position.z, b.minZ, b.maxZ)
      const curFloor = camera.position.y - eyeH
      const gy = Math.max(minG, world.getHeight(gx, gz, curFloor)) + eyeH
      walkPos.set(gx, gy, gz)
      if (world.colliders?.length) {
        resolveCollisions(walkPos, world.colliders, {
          radius: world.walkRadius ?? (world.isIndoor ? 0.36 : 0.45),
          eyeHeight: eyeH,
        })
      }
      world.clampWalk?.(walkPos, walkPos)
      const dir = new T.Vector3()
      camera.getWorldDirection(dir)
      walkYaw = Math.atan2(-dir.x, -dir.z)
      walkPitch = T.MathUtils.clamp(Math.asin(T.MathUtils.clamp(dir.y, -0.95, 0.95)), -0.8, 0.8)
      walkVy = 0
    } else if (nextMode === 'vista' && world) {
      applyVista(vistaIndex, false)
    } else if (nextMode === 'cinematic' && world?.cinematicShots?.length) {
      cineShotIndex = vistaIndex % world.cinematicShots.length
      cineShotElapsed = 0
      const s = world.cinematicShots[cineShotIndex]
      camera.position.set(...s.fromPos)
      currentLook.set(...s.fromLook)
      camera.lookAt(currentLook)
    }
    mode = nextMode
    return mode
  }

  function setTouchMove(patch) {
    if ('x' in patch) touchMove.x = T.MathUtils.clamp(patch.x, -1, 1)
    if ('y' in patch) touchMove.y = T.MathUtils.clamp(patch.y, -1, 1)
    if ('sprint' in patch) touchMove.sprint = Boolean(patch.sprint)
    if ('jump' in patch) touchMove.jump = Boolean(patch.jump)
  }

  const tmpLook = new T.Vector3()
  const tmpDir = new T.Vector3()
  const tmpEuler = new T.Euler(0, 0, 0, 'YXZ')

  function update(dt) {
    if (!world) return

    if (mode === 'vista') {
      const k = 1 - Math.exp(-dt * 4.4)
      camera.position.lerp(desiredPos, k)
      if (!world.isIndoor) {
        const minAir = Math.max(0.5, world.getHeight(camera.position.x, camera.position.z)) + 1.4
        if (camera.position.y < minAir) camera.position.y = minAir
      }
      // Apply user free-look yaw/pitch offsets smoothly around the curated vista direction
      tmpDir.copy(desiredLook).sub(desiredPos)
      const dist = Math.max(1, tmpDir.length())
      tmpDir.divideScalar(dist)
      const baseYaw = Math.atan2(-tmpDir.x, -tmpDir.z)
      const basePitch = Math.asin(T.MathUtils.clamp(tmpDir.y, -0.95, 0.95))
      const finalYaw = baseYaw + vistaYawOffset
      const finalPitch = T.MathUtils.clamp(basePitch + vistaPitchOffset, -1.1, 1.15)
      tmpLook.set(
        camera.position.x - Math.sin(finalYaw) * Math.cos(finalPitch) * dist,
        camera.position.y + Math.sin(finalPitch) * dist,
        camera.position.z - Math.cos(finalYaw) * Math.cos(finalPitch) * dist,
      )
      currentLook.lerp(tmpLook, 1 - Math.exp(-dt * 9))
      camera.lookAt(currentLook)
      return
    }

    if (mode === 'cinematic') {
      if (world.cinematicShots?.length) {
        const shot = world.cinematicShots[cineShotIndex]
        const dur = shot.duration || 8.5
        cineShotElapsed += dt
        if (cineShotElapsed >= dur) {
          cineShotIndex = (cineShotIndex + 1) % world.cinematicShots.length
          cineShotElapsed = 0
          const nextShot = world.cinematicShots[cineShotIndex]
          camera.position.set(...nextShot.fromPos)
          currentLook.set(...nextShot.fromLook)
          camera.lookAt(currentLook)
          return
        }
        const u = cineShotElapsed / dur
        const s = u * u * (3 - 2 * u)
        desiredPos.set(
          T.MathUtils.lerp(shot.fromPos[0], shot.toPos[0], s),
          T.MathUtils.lerp(shot.fromPos[1], shot.toPos[1], s),
          T.MathUtils.lerp(shot.fromPos[2], shot.toPos[2], s),
        )
        desiredLook.set(
          T.MathUtils.lerp(shot.fromLook[0], shot.toLook[0], s),
          T.MathUtils.lerp(shot.fromLook[1], shot.toLook[1], s),
          T.MathUtils.lerp(shot.fromLook[2], shot.toLook[2], s),
        )
        camera.position.lerp(desiredPos, 1 - Math.exp(-dt * 5))
        currentLook.lerp(desiredLook, 1 - Math.exp(-dt * 5))
        camera.lookAt(currentLook)
        return
      }
      cineT = (cineT + dt / 52) % 1
      const targetP = cinePosCurve.getPointAt(cineT)
      const targetL = cineLookCurve.getPointAt(cineT)
      // Guarantee cinematic flythrough never clips terrain or obstacles
      const minClear = Math.max(0.8, world.getHeight(targetP.x, targetP.z)) + 3.2
      if (targetP.y < minClear) targetP.y = minClear
      if (world.colliders?.length) {
        resolveCollisions(targetP, world.colliders, {
          radius: 1.6,
          eyeHeight: 0.9,
          stepClearance: -0.6,
        })
      }
      camera.position.lerp(targetP, 1 - Math.exp(-dt * 2.8))
      const liveMin = Math.max(0.8, world.getHeight(camera.position.x, camera.position.z)) + 2.4
      if (camera.position.y < liveMin) camera.position.y = liveMin
      currentLook.lerp(targetL, 1 - Math.exp(-dt * 2.8))
      camera.lookAt(currentLook)
      return
    }

    // Walk mode (First-person ground / multi-story indoor exploration)
    const held = (a, b) => Number(keys.has(a) || keys.has(b))
    const fwdInput = T.MathUtils.clamp(
      held('KeyW', 'ArrowUp') - held('KeyS', 'ArrowDown') + touchMove.y,
      -1,
      1,
    )
    const strafeInput = T.MathUtils.clamp(
      held('KeyD', 'ArrowRight') - held('KeyA', 'ArrowLeft') + touchMove.x,
      -1,
      1,
    )
    const sprint = Boolean(
      held('ShiftLeft', 'ShiftRight') || touchMove.sprint,
    )
    const baseSpeed = world.walkSpeed ?? 8.5
    const speed = sprint ? baseSpeed * 1.85 : baseSpeed

    const sinY = Math.sin(walkYaw)
    const cosY = Math.cos(walkYaw)
    let moveX = -sinY * fwdInput + cosY * strafeInput
    let moveZ = -cosY * fwdInput - sinY * strafeInput
    const moveMag = Math.hypot(moveX, moveZ)
    if (moveMag > 1) {
      moveX /= moveMag
      moveZ /= moveMag
    }

    prevWalkPos.copy(walkPos)
    const bounds = world.walkBounds || {
      minX: -148,
      maxX: 148,
      minZ: -148,
      maxZ: 148,
    }
    walkPos.x = T.MathUtils.clamp(
      walkPos.x + moveX * speed * dt,
      bounds.minX,
      bounds.maxX,
    )
    walkPos.z = T.MathUtils.clamp(
      walkPos.z + moveZ * speed * dt,
      bounds.minZ,
      bounds.maxZ,
    )
    const eyeH = world.eyeHeight ?? 1.85
    if (world.colliders?.length) {
      resolveCollisions(walkPos, world.colliders, {
        radius: world.walkRadius ?? (world.isIndoor ? 0.36 : 0.45),
        eyeHeight: eyeH,
      })
    }
    world.clampWalk?.(walkPos, prevWalkPos)

    const minG = world.minGroundY ?? 0.35
    const groundY =
      Math.max(minG, world.getHeight(walkPos.x, walkPos.z, walkPos.y - eyeH)) +
      eyeH
    if ((keys.has('Space') || touchMove.jump) && grounded) {
      walkVy = world.isIndoor ? 4.8 : 6.8
      grounded = false
      touchMove.jump = false
    }
    if (!grounded) {
      walkVy -= 18 * dt
      walkPos.y += walkVy * dt
      if (walkPos.y <= groundY) {
        walkPos.y = groundY
        walkVy = 0
        grounded = true
      }
    } else {
      walkPos.y = T.MathUtils.damp(walkPos.y, groundY, 14, dt)
    }

    if (moveMag > 0.08 && grounded) {
      bobPhase += dt * (sprint ? 12 : 8.5)
    }
    const bobAmp = world.isIndoor ? 0.032 : 0.055
    const bob = grounded ? Math.sin(bobPhase) * bobAmp * Math.min(1, moveMag) : 0

    camera.position.set(walkPos.x, walkPos.y + bob, walkPos.z)
    tmpEuler.set(walkPitch, walkYaw, 0, 'YXZ')
    camera.quaternion.setFromEuler(tmpEuler)
  }

  function resetCinematic() {
    cineT = 0
    cineShotIndex = 0
    cineShotElapsed = 0
    if (!world) return
    if (world.cinematicShots?.length) {
      const s0 = world.cinematicShots[0]
      camera.position.set(...s0.fromPos)
      currentLook.set(...s0.fromLook)
      camera.lookAt(currentLook)
    } else if (cinePosCurve) {
      camera.position.copy(cinePosCurve.getPointAt(0))
      currentLook.copy(cineLookCurve.getPointAt(0))
      camera.lookAt(currentLook)
    }
  }

  return {
    setWorld,
    setMode,
    resetCinematic,
    setVista: (idx) => applyVista(idx, false),
    setTouchMove,
    update,
    getMode: () => mode,
    getVistaIndex: () => vistaIndex,
  }
}
