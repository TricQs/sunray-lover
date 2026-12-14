import * as T from 'three/webgpu'
import { uniform } from 'three/tsl'

export const clock = uniform(0)
export const sun = uniform(new T.Vector3(0.55, 0.24, -0.8).normalize())
export const daylight = uniform(1)
export const night = uniform(0)
export const golden = uniform(0.75)
export const lamps = uniform(0)
export const warmth = uniform(new T.Color(0xffc985))
export const skyHorizon = uniform(new T.Color(0xffb574))
export const skyZenith = uniform(new T.Color(0x3a6494))

// User-tunable volumetric God Ray & atmosphere uniforms
export const rayIntensity = uniform(1.15)
export const rayHaze = uniform(1.0)
export const rayReach = uniform(1.0)
// 0 = World-Wide (omnidirectional + distant world shafts), 0.2 = Wide 360°, 1.0 = POV Only
export const rayPovWeight = uniform(0.0)
export const rayWorldBeams = uniform(1.0)
export const cloudGaps = uniform(1.0)

// Interactive Atmosphere & Special FX uniforms (toggleable via UI)
export const auroraEnabled = uniform(1.0)
export const fireworksEnabled = uniform(1.0)
export const rainAmount = uniform(0.0)
export const rainState = { enabled: false }

export const GODRAY_MODES = {
  world: {
    label: 'World-Wide',
    desc: 'Near + far volumetric rays visible from any angle & distance',
    povWeight: 0.0,
    worldBeams: 1.0,
    densityScale: 1.15,
    maxDensity: 0.92,
    attenScale: 0.42,
  },
  omni: {
    label: 'Wide 360°',
    desc: 'Volumetric shadow rays visible sideways and all around you',
    povWeight: 0.16,
    worldBeams: 0.42,
    densityScale: 0.95,
    maxDensity: 0.78,
    attenScale: 0.68,
  },
  pov: {
    label: 'POV Only',
    desc: 'Camera-facing Mie scattering — strongest when looking toward the sun',
    povWeight: 1.0,
    worldBeams: 0.0,
    densityScale: 0.9,
    maxDensity: 0.82,
    attenScale: 0.95,
  },
}

export function random(seed = 1337) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 4294967296
  }
}

const smooth = (t) => t * t * (3 - 2 * t)

export function hash2D(i, j, seed = 0) {
  let h =
    Math.imul(i | 0, 374761393) +
    Math.imul(j | 0, 668265263) +
    Math.imul(seed | 0, 1442695041)
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 2147483648 - 1
}

export function noise2D(x, z, scale = 1, seed = 0) {
  const sx = x / scale
  const sz = z / scale
  const i = Math.floor(sx)
  const j = Math.floor(sz)
  const a = smooth(sx - i)
  const b = smooth(sz - j)
  const n00 = hash2D(i, j, seed)
  const n10 = hash2D(i + 1, j, seed)
  const n01 = hash2D(i, j + 1, seed)
  const n11 = hash2D(i + 1, j + 1, seed)
  return (n00 * (1 - a) + n10 * a) * (1 - b) + (n01 * (1 - a) + n11 * a) * b
}

export function fbm2D(x, z, baseScale = 32, octaves = 4, seed = 0) {
  let sum = 0
  let amp = 0.5
  let freq = 1
  let norm = 0
  for (let o = 0; o < octaves; o++) {
    sum += amp * noise2D(x * freq, z * freq, baseScale, seed + o * 31)
    norm += amp
    amp *= 0.5
    freq *= 2.04
  }
  return sum / norm
}

export function ridged2D(x, z, baseScale = 48, octaves = 4, seed = 17) {
  let sum = 0
  let amp = 0.55
  let freq = 1
  let norm = 0
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(noise2D(x * freq, z * freq, baseScale, seed + o * 47))
    sum += amp * n * n
    norm += amp
    amp *= 0.48
    freq *= 2.08
  }
  return sum / norm
}
