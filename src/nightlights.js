import * as T from 'three/webgpu'
import { lamps } from './config.js'

/**
 * High-performance pooled PointLight system for nighttime lanterns & streetlamps.
 * Keeps GPU light count tiny (e.g. 6–8 lights total instead of 44+) by binding
 * pinned hero lights + dynamically snapping remaining slots to the nearest light
 * sources around the camera whenever the camera moves.
 */
export function createLightPool(
  parent,
  {
    sources = [],
    count = 6,
    color = 0xffb662,
    maxIntensity = 24,
    distance = 26,
    decay = 1.55,
  },
) {
  const poolSize = Math.min(count, sources.length)
  const lights = []
  for (let i = 0; i < poolSize; i++) {
    const l = new T.PointLight(color, 0, distance, decay)
    l.visible = false
    parent.add(l)
    lights.push(l)
  }

  const pinned = sources.filter((s) => s.pinned)
  const dynamic = sources.filter((s) => !s.pinned)
  const lastCam = new T.Vector3(Infinity, Infinity, Infinity)
  const activeSources = new Array(poolSize).fill(null)

  function assignClosest(camPos) {
    let slot = 0
    for (let i = 0; i < pinned.length && slot < poolSize; i++) {
      activeSources[slot++] = pinned[i]
    }
    const need = poolSize - slot
    if (need <= 0 || dynamic.length === 0) return

    // Pick `need` closest dynamic light sources to camera without allocating new arrays
    const picked = []
    for (let i = 0; i < dynamic.length; i++) {
      const s = dynamic[i]
      const d2 =
        (s.x - camPos.x) ** 2 +
        (s.y - camPos.y) ** 2 +
        (s.z - camPos.z) ** 2
      if (picked.length < need) {
        picked.push({ s, d2 })
        if (picked.length === need) picked.sort((a, b) => a.d2 - b.d2)
      } else if (d2 < picked[need - 1].d2) {
        picked[need - 1] = { s, d2 }
        picked.sort((a, b) => a.d2 - b.d2)
      }
    }
    for (let i = 0; i < picked.length && slot < poolSize; i++) {
      activeSources[slot++] = picked[i].s
    }
  }

  function update(camera) {
    const lv = lamps.value
    if (lv <= 0.008 || poolSize === 0) {
      for (let i = 0; i < poolSize; i++) lights[i].visible = false
      return
    }
    if (camera && camera.position.distanceToSquared(lastCam) > 0.36) {
      lastCam.copy(camera.position)
      assignClosest(camera.position)
      for (let i = 0; i < poolSize; i++) {
        const src = activeSources[i]
        if (!src) continue
        const l = lights[i]
        l.position.set(src.x, src.y, src.z)
        l.distance = src.distance ?? distance
        if (src.color !== undefined) l.color.setHex(src.color)
        else l.color.setHex(color)
      }
    }
    for (let i = 0; i < poolSize; i++) {
      const src = activeSources[i]
      const l = lights[i]
      if (!src) {
        l.visible = false
        continue
      }
      l.visible = true
      l.intensity = (src.intensity ?? maxIntensity) * lv
    }
  }

  return { lights, update }
}
