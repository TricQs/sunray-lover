// Nanite-style virtualized foliage for Three.js WebGPU.
//
// Unreal's Nanite streams clustered geometry and picks detail per cluster from its projected
// screen-space error. This module applies the same idea to procedural trees:
//   1. Every tree archetype is grown ONCE as a high-detail skeleton (branches + leaf tips).
//   2. Four LOD meshes are derived from that same skeleton, so silhouettes stay consistent:
//      LOD0 ≈ thousands of individual leaf cards + full branch hierarchy,
//      LOD1 / LOD2 = area-preserving card merges + pruned branches, LOD3 = volumetric proxy clumps.
//   3. Instances live in spatial clusters (grid cells). Each frame, clusters are frustum tested,
//      then every instance picks its LOD from its projected pixel radius (with hysteresis),
//      and is packed into GPU instance buffers. Only `count` matrices are uploaded.
//   4. Off-screen trees near the camera are kept as cheap proxies so they still cast shadows
//      (and therefore volumetric god-ray shafts) into view.
//
// The module is self-contained (procedural textures included) so it can be shared across projects.

import * as T from 'three/webgpu'
import {
  attribute,
  texture,
  uv,
  vec3,
  vec4,
  float,
  mix,
  color,
  uniform,
  positionGeometry,
  positionLocal,
  positionWorld,
  cameraPosition,
  normalViewGeometry,
  mx_noise_float,
} from 'three/tsl'

export const naniteViz = uniform(0)

const LOD_TINTS = [0x38ff7a, 0x3aa6ff, 0xffd13a, 0xff4d6d]

function mulberry(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ---------------------------------------------------------------------------
// Species presets
// ---------------------------------------------------------------------------
export const TREE_SPECIES = {
  spruce: {
    kind: 'conifer',
    leaf: 'needle',
    height: [11, 17],
    crownR: 3.1,
    trunkR: 0.3,
    bark: 0x3a2c22,
    leafA: 0x173020,
    leafB: 0x355431,
    cardSize: 1.12,
    cardsPerTip: 4,
    sway: 0.06,
  },
  sugi: {
    kind: 'conifer',
    leaf: 'needle',
    height: [16, 24],
    crownR: 2.3,
    trunkR: 0.36,
    bark: 0x5a3a28,
    leafA: 0x1d3a26,
    leafB: 0x3e5d34,
    cardSize: 1.18,
    cardsPerTip: 4,
    sway: 0.05,
  },
  sakura: {
    kind: 'broad',
    leaf: 'blossom',
    height: [6, 8.5],
    trunkR: 0.27,
    bark: 0x3b2a27,
    leafA: 0xf2b3c8,
    leafB: 0xffe4ee,
    children: [5, 3, 3],
    splitAngle: 0.95,
    lengthDecay: 0.66,
    radiusDecay: 0.58,
    trunkFrac: 0.34,
    droop: 0.16,
    cardSize: 0.98,
    cardsPerTip: 9,
    sway: 0.09,
  },
  momiji: {
    kind: 'broad',
    leaf: 'maple',
    height: [5.5, 8.5],
    trunkR: 0.22,
    bark: 0x4a3b33,
    leafA: 0xb42a18,
    leafB: 0xf2862b,
    children: [4, 3, 3],
    splitAngle: 0.85,
    lengthDecay: 0.68,
    radiusDecay: 0.6,
    trunkFrac: 0.3,
    droop: 0.1,
    cardSize: 0.94,
    cardsPerTip: 9,
    sway: 0.1,
  },
  zelkova: {
    kind: 'broad',
    leaf: 'broad',
    height: [9, 13],
    trunkR: 0.34,
    bark: 0x5b5148,
    leafA: 0x2f5426,
    leafB: 0x6f913b,
    children: [4, 3, 3],
    splitAngle: 0.58,
    lengthDecay: 0.7,
    radiusDecay: 0.6,
    trunkFrac: 0.3,
    droop: 0.05,
    cardSize: 1.14,
    cardsPerTip: 9,
    sway: 0.07,
  },
  alder: {
    kind: 'broad',
    leaf: 'broad',
    height: [6.5, 11.0],
    trunkR: 0.28,
    bark: 0x4f4336,
    leafA: 0x284d22,
    leafB: 0x6c8d3c,
    children: [4, 3, 3],
    splitAngle: 0.74,
    lengthDecay: 0.68,
    radiusDecay: 0.59,
    trunkFrac: 0.28,
    droop: 0.14,
    cardSize: 1.06,
    cardsPerTip: 9,
    sway: 0.09,
  },
  kuromatsu: {
    kind: 'pine-jp',
    leaf: 'needle',
    height: [5, 8],
    trunkR: 0.26,
    bark: 0x3a3029,
    leafA: 0x1e3826,
    leafB: 0x3b5a33,
    cardSize: 0.86,
    cardsPerTip: 6,
    sway: 0.05,
  },
  bamboo: {
    kind: 'bamboo',
    leaf: 'bamboo',
    height: [9, 13],
    trunkR: 0.065,
    bark: 0x7f9a4c,
    leafA: 0x557f34,
    leafB: 0xa2bd5c,
    cardSize: 1.0,
    cardsPerTip: 3,
    sway: 0.22,
  },
}

// ---------------------------------------------------------------------------
// Procedural textures (grayscale + alpha; species tint applied in shader)
// ---------------------------------------------------------------------------
function canvasTex(size, draw, { srgb = true, alpha = true } = {}) {
  if (typeof document === 'undefined') {
    const t = new T.DataTexture(new Uint8Array([200, 200, 200, 255]), 1, 1)
    t.needsUpdate = true
    return { tex: t, canvas: null }
  }
  const c = document.createElement('canvas')
  c.width = c.height = size
  const ctx = c.getContext('2d')
  if (!alpha) {
    ctx.fillStyle = '#808080'
    ctx.fillRect(0, 0, size, size)
  }
  draw(ctx, size)
  const tex = new T.CanvasTexture(c)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.anisotropy = 8
  if (srgb) tex.colorSpace = T.SRGBColorSpace
  tex.needsUpdate = true
  return { tex, canvas: c }
}

function normalFromCanvas(src, strength = 2.2) {
  if (!src) {
    const t = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
    t.needsUpdate = true
    return t
  }
  const s = src.width
  const img = src.getContext('2d').getImageData(0, 0, s, s).data
  const out = document.createElement('canvas')
  out.width = out.height = s
  const octx = out.getContext('2d')
  const o = octx.createImageData(s, s)
  const h = (x, y) => img[(((y + s) % s) * s + ((x + s) % s)) * 4] / 255
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const dx = (h(x + 1, y) - h(x - 1, y)) * strength
      const dy = (h(x, y + 1) - h(x, y - 1)) * strength
      const len = Math.hypot(dx, dy, 1)
      const i = (y * s + x) * 4
      o.data[i] = ((-dx / len) * 0.5 + 0.5) * 255
      o.data[i + 1] = ((-dy / len) * 0.5 + 0.5) * 255
      o.data[i + 2] = (1 / len) * 255
      o.data[i + 3] = 255
    }
  }
  octx.putImageData(o, 0, 0)
  const tex = new T.CanvasTexture(out)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}

const leafCache = new Map()
function leafTexture(kind) {
  if (leafCache.has(kind)) return leafCache.get(kind)
  const r = mulberry(kind.length * 977 + 13)
  const { tex } = canvasTex(256, (ctx, s) => {
    ctx.clearRect(0, 0, s, s)
    const g = (l) => `rgb(${l},${l},${l})`
    if (kind === 'needle') {
      // Dense tufts of fine needles radiating from small twigs
      for (let tuft = 0; tuft < 7; tuft++) {
        const cx = s * (0.2 + r() * 0.6)
        const cy = s * (0.25 + r() * 0.55)
        for (let i = 0; i < 46; i++) {
          const a = r() * Math.PI * 2
          const len = s * (0.1 + r() * 0.13)
          ctx.strokeStyle = g(120 + r() * 135 | 0)
          ctx.lineWidth = 1.4 + r() * 1.2
          ctx.beginPath()
          ctx.moveTo(cx, cy)
          ctx.lineTo(cx + Math.cos(a) * len, cy + Math.sin(a) * len)
          ctx.stroke()
        }
      }
    } else if (kind === 'bamboo') {
      for (let i = 0; i < 9; i++) {
        const a = -Math.PI / 2 + (r() - 0.5) * 2.4
        const len = s * (0.32 + r() * 0.16)
        const cx = s * 0.5
        const cy = s * 0.62
        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(a + Math.PI / 2)
        ctx.fillStyle = g(150 + r() * 100 | 0)
        ctx.beginPath()
        ctx.moveTo(0, 0)
        ctx.quadraticCurveTo(len * 0.09, -len * 0.5, 0, -len)
        ctx.quadraticCurveTo(-len * 0.09, -len * 0.5, 0, 0)
        ctx.fill()
        ctx.restore()
      }
    } else if (kind === 'blossom') {
      // Five-petal cherry blossoms with darker centres + a few young leaves
      for (let i = 0; i < 16; i++) {
        const cx = s * (0.14 + r() * 0.72)
        const cy = s * (0.14 + r() * 0.72)
        const pr = s * (0.045 + r() * 0.03)
        const rot = r() * Math.PI
        for (let p = 0; p < 5; p++) {
          const a = rot + (p / 5) * Math.PI * 2
          ctx.fillStyle = g(215 + r() * 40 | 0)
          ctx.beginPath()
          ctx.ellipse(cx + Math.cos(a) * pr, cy + Math.sin(a) * pr, pr * 0.95, pr * 0.66, a, 0, Math.PI * 2)
          ctx.fill()
        }
        ctx.fillStyle = g(150)
        ctx.beginPath()
        ctx.arc(cx, cy, pr * 0.42, 0, Math.PI * 2)
        ctx.fill()
      }
    } else if (kind === 'maple') {
      // Palmate 5–7 lobed Japanese maple leaves
      for (let i = 0; i < 9; i++) {
        const cx = s * (0.18 + r() * 0.64)
        const cy = s * (0.18 + r() * 0.64)
        const R = s * (0.085 + r() * 0.05)
        const rot = r() * Math.PI * 2
        ctx.fillStyle = g(170 + r() * 85 | 0)
        ctx.beginPath()
        const lobes = 7
        for (let k = 0; k <= lobes * 2; k++) {
          const a = rot + (k / (lobes * 2)) * Math.PI * 2
          const rr = k % 2 === 0 ? R : R * 0.42
          const x = cx + Math.cos(a) * rr
          const y = cy + Math.sin(a) * rr
          if (k === 0) ctx.moveTo(x, y)
          else ctx.lineTo(x, y)
        }
        ctx.closePath()
        ctx.fill()
      }
    } else {
      // Broad ovate leaves with midribs
      for (let i = 0; i < 11; i++) {
        const cx = s * (0.16 + r() * 0.68)
        const cy = s * (0.16 + r() * 0.68)
        const L = s * (0.09 + r() * 0.05)
        const rot = r() * Math.PI * 2
        ctx.save()
        ctx.translate(cx, cy)
        ctx.rotate(rot)
        ctx.fillStyle = g(150 + r() * 105 | 0)
        ctx.beginPath()
        ctx.ellipse(0, 0, L, L * 0.48, 0, 0, Math.PI * 2)
        ctx.fill()
        ctx.strokeStyle = 'rgba(60,60,60,0.5)'
        ctx.lineWidth = 1.2
        ctx.beginPath()
        ctx.moveTo(-L, 0)
        ctx.lineTo(L, 0)
        ctx.stroke()
        ctx.restore()
      }
    }
  })
  tex.generateMipmaps = true
  leafCache.set(kind, tex)
  return tex
}

let barkCache = null
function barkTextures() {
  if (barkCache) return barkCache
  const r = mulberry(4242)
  const { tex, canvas } = canvasTex(
    256,
    (ctx, s) => {
      ctx.fillStyle = '#9a9a9a'
      ctx.fillRect(0, 0, s, s)
      // Vertical fissured ridges
      for (let i = 0; i < 70; i++) {
        const x = r() * s
        const w = 2 + r() * 7
        const l = 70 + r() * 110
        ctx.fillStyle = `rgb(${l | 0},${l | 0},${l | 0})`
        let y = -10
        ctx.beginPath()
        ctx.moveTo(x, y)
        while (y < s + 10) {
          y += 12 + r() * 20
          ctx.lineTo(x + (r() - 0.5) * 6, y)
        }
        ctx.lineWidth = w
        ctx.strokeStyle = ctx.fillStyle
        ctx.stroke()
      }
      for (let i = 0; i < 900; i++) {
        const l = 90 + r() * 120
        ctx.fillStyle = `rgba(${l | 0},${l | 0},${l | 0},0.35)`
        ctx.fillRect(r() * s, r() * s, 1 + r() * 3, 2 + r() * 6)
      }
    },
    { alpha: false },
  )
  barkCache = { map: tex, normal: normalFromCanvas(canvas, 2.6) }
  return barkCache
}

// ---------------------------------------------------------------------------
// Skeleton growth
// ---------------------------------------------------------------------------
const V = (x = 0, y = 0, z = 0) => new T.Vector3(x, y, z)

function randUnit(r) {
  const u = r() * 2 - 1
  const a = r() * Math.PI * 2
  const s = Math.sqrt(1 - u * u)
  return V(Math.cos(a) * s, u, Math.sin(a) * s)
}

function perpendicular(dir) {
  const ref = Math.abs(dir.y) < 0.92 ? V(0, 1, 0) : V(1, 0, 0)
  return ref.clone().cross(dir).normalize()
}

function growBroadleaf(spec, r) {
  const H = spec.height[0] + r() * (spec.height[1] - spec.height[0])
  const segs = []
  const tips = []
  const maxDepth = spec.children.length
  function branch(start, dir, len, rad, depth) {
    const n = depth === 0 ? 5 : 3
    let p = start.clone()
    let d = dir.clone()
    let rr = rad
    const nodes = []
    for (let i = 0; i < n; i++) {
      const wob = randUnit(r).multiplyScalar(depth === 0 ? 0.12 : 0.3)
      d.add(wob)
      d.y += depth === 0 ? 0.08 : -spec.droop * (depth / maxDepth)
      d.normalize()
      const next = p.clone().addScaledVector(d, len / n)
      const r1 = rr * (depth === 0 ? 0.9 : 0.8)
      segs.push({ a: p.clone(), b: next.clone(), r0: rr, r1, depth })
      nodes.push({ p: next.clone(), d: d.clone(), r: r1 })
      p = next
      rr = r1
    }
    if (depth >= maxDepth) {
      tips.push({ p: p.clone(), d: d.clone() })
      if (nodes.length > 1) tips.push({ p: nodes[nodes.length - 2].p.clone(), d: d.clone() })
      return
    }
    const kids = spec.children[depth]
    const golden = 2.39996
    const base = r() * Math.PI * 2
    for (let k = 0; k < kids; k++) {
      const nodeIdx =
        depth === 0
          ? Math.min(nodes.length - 1, Math.floor(nodes.length * (spec.trunkFrac + (k / kids) * (1 - spec.trunkFrac))))
          : Math.min(nodes.length - 1, 1 + Math.floor(r() * (nodes.length - 1)))
      const node = nodes[nodeIdx]
      const side = perpendicular(node.d)
      const az = base + k * golden
      const q = new T.Quaternion().setFromAxisAngle(node.d, az)
      side.applyQuaternion(q)
      const cd = node.d
        .clone()
        .multiplyScalar(Math.cos(spec.splitAngle))
        .addScaledVector(side, Math.sin(spec.splitAngle))
        .normalize()
      const childLen = len * spec.lengthDecay * (0.85 + r() * 0.3) * (depth === 0 ? 0.95 : 1)
      branch(node.p, cd, childLen, node.r * spec.radiusDecay, depth + 1)
    }
  }
  const trunkLen = H * 0.48
  branch(V(0, 0, 0), V((r() - 0.5) * 0.12, 1, (r() - 0.5) * 0.12).normalize(), trunkLen, spec.trunkR, 0)
  return { segs, tips, height: H }
}

function growConifer(spec, r) {
  const H = spec.height[0] + r() * (spec.height[1] - spec.height[0])
  const segs = []
  const tips = []
  const trunkSegs = 8
  for (let i = 0; i < trunkSegs; i++) {
    const y0 = (i / trunkSegs) * H
    const y1 = ((i + 1) / trunkSegs) * H
    const r0 = spec.trunkR * (1 - (i / trunkSegs) * 0.9)
    const r1 = spec.trunkR * (1 - ((i + 1) / trunkSegs) * 0.9)
    segs.push({ a: V(0, y0, 0), b: V(0, y1, 0), r0, r1, depth: 0 })
  }
  const crownBase = H * 0.16
  let y = crownBase
  let whorl = 0
  while (y < H * 0.97) {
    const t = (y - crownBase) / (H - crownBase)
    const len = spec.crownR * Math.pow(1 - t, 0.95) + 0.35
    const count = 5 + Math.floor(r() * 3)
    const rot = whorl * 0.7 + r()
    for (let k = 0; k < count; k++) {
      const a = rot + (k / count) * Math.PI * 2
      const droop = -0.18 - r() * 0.22 + t * 0.35
      const d = V(Math.cos(a), droop, Math.sin(a)).normalize()
      const start = V(0, y, 0)
      const mid = start.clone().addScaledVector(d, len * 0.55)
      const d2 = d.clone()
      d2.y -= 0.18
      d2.normalize()
      const end = mid.clone().addScaledVector(d2, len * 0.45)
      const br = spec.trunkR * 0.16 * (1 - t * 0.6)
      segs.push({ a: start, b: mid, r0: br, r1: br * 0.7, depth: 1 })
      segs.push({ a: mid, b: end, r0: br * 0.7, r1: br * 0.35, depth: 2 })
      const steps = Math.max(2, Math.round(len / 0.7))
      for (let s = 1; s <= steps; s++) {
        const f = s / steps
        const p = f < 0.55 ? start.clone().lerp(mid, f / 0.55) : mid.clone().lerp(end, (f - 0.55) / 0.45)
        tips.push({ p, d: f < 0.55 ? d.clone() : d2.clone() })
      }
    }
    y += 0.42 + r() * 0.22
    whorl++
  }
  tips.push({ p: V(0, H * 0.98, 0), d: V(0, 1, 0) })
  return { segs, tips, height: H }
}

function growJapanesePine(spec, r) {
  // Niwaki-style black pine: leaning, twisting trunk with layered horizontal cloud pads
  const H = spec.height[0] + r() * (spec.height[1] - spec.height[0])
  const segs = []
  const tips = []
  const lean = V(r() - 0.5, 0, r() - 0.5).normalize().multiplyScalar(0.55)
  let p = V(0, 0, 0)
  let rad = spec.trunkR
  const trunkPts = []
  const n = 6
  for (let i = 0; i < n; i++) {
    const f = (i + 1) / n
    const next = V(
      lean.x * H * f * f + Math.sin(f * 5 + r()) * 0.35,
      H * f * 0.82,
      lean.z * H * f * f + Math.cos(f * 4 + r()) * 0.35,
    )
    const r1 = rad * 0.82
    segs.push({ a: p.clone(), b: next.clone(), r0: rad, r1, depth: 0 })
    trunkPts.push({ p: next.clone(), r: r1 })
    p = next
    rad = r1
  }
  const pads = 5 + Math.floor(r() * 3)
  for (let k = 0; k < pads; k++) {
    const src = trunkPts[Math.min(trunkPts.length - 1, 2 + Math.floor((k / pads) * (trunkPts.length - 2)))]
    const a = k * 2.2 + r()
    const reach = 1.4 + r() * 1.6 * (1 - k / pads) + 0.4
    const d = V(Math.cos(a), 0.15 + r() * 0.2, Math.sin(a)).normalize()
    const end = src.p.clone().addScaledVector(d, reach)
    segs.push({ a: src.p.clone(), b: end.clone(), r0: src.r * 0.55, r1: src.r * 0.3, depth: 1 })
    const padR = 0.9 + r() * 0.6
    const padTips = 9
    for (let t = 0; t < padTips; t++) {
      const aa = (t / padTips) * Math.PI * 2 + r()
      const rr = Math.sqrt(r()) * padR
      tips.push({
        p: end.clone().add(V(Math.cos(aa) * rr, 0.15 + r() * 0.2, Math.sin(aa) * rr)),
        d: V(0, 1, 0),
        flat: true,
      })
    }
  }
  // Crown pad on top
  for (let t = 0; t < 10; t++) {
    const aa = r() * Math.PI * 2
    const rr = Math.sqrt(r()) * 1.1
    tips.push({ p: p.clone().add(V(Math.cos(aa) * rr, 0.3 + r() * 0.25, Math.sin(aa) * rr)), d: V(0, 1, 0), flat: true })
  }
  return { segs, tips, height: H }
}

function growBamboo(spec, r) {
  const H = spec.height[0] + r() * (spec.height[1] - spec.height[0])
  const segs = []
  const tips = []
  const lean = V(r() - 0.5, 0, r() - 0.5).multiplyScalar(0.12)
  const nodes = 12
  let p = V(0, 0, 0)
  for (let i = 0; i < nodes; i++) {
    const f = (i + 1) / nodes
    const next = V(lean.x * H * f * f, H * f, lean.z * H * f * f)
    const rr = spec.trunkR * (1 - f * 0.35)
    segs.push({ a: p.clone(), b: next.clone(), r0: rr * 1.04, r1: rr, depth: 0, node: true })
    if (f > 0.45) {
      for (let k = 0; k < 2; k++) {
        const a = r() * Math.PI * 2
        const d = V(Math.cos(a), 0.35, Math.sin(a)).normalize()
        const end = next.clone().addScaledVector(d, 0.6 + r() * 0.7 * (1 - f) + 0.3)
        segs.push({ a: next.clone(), b: end.clone(), r0: rr * 0.25, r1: rr * 0.12, depth: 1 })
        tips.push({ p: end.clone(), d })
      }
    }
    p = next
  }
  tips.push({ p: p.clone(), d: V(0, 1, 0) })
  return { segs, tips, height: H }
}

function growSkeleton(spec, r) {
  if (spec.kind === 'conifer') return growConifer(spec, r)
  if (spec.kind === 'pine-jp') return growJapanesePine(spec, r)
  if (spec.kind === 'bamboo') return growBamboo(spec, r)
  return growBroadleaf(spec, r)
}

// ---------------------------------------------------------------------------
// Geometry builders
// ---------------------------------------------------------------------------
class GeoBuilder {
  constructor() {
    this.pos = []
    this.nrm = []
    this.uvs = []
    this.tint = []
    this.idx = []
  }
  get vcount() {
    return this.pos.length / 3
  }
  vert(p, n, u, v, tint) {
    this.pos.push(p.x, p.y, p.z)
    this.nrm.push(n.x, n.y, n.z)
    this.uvs.push(u, v)
    this.tint.push(tint)
  }
  build() {
    const g = new T.BufferGeometry()
    g.setAttribute('position', new T.Float32BufferAttribute(this.pos, 3))
    g.setAttribute('normal', new T.Float32BufferAttribute(this.nrm, 3))
    g.setAttribute('uv', new T.Float32BufferAttribute(this.uvs, 2))
    g.setAttribute('aTint', new T.Float32BufferAttribute(this.tint, 1))
    g.setIndex(this.idx)
    g.computeBoundingSphere()
    return g
  }
}

function addTube(b, seg, radial, tint) {
  const axis = seg.b.clone().sub(seg.a)
  const len = axis.length()
  if (len < 1e-4) return
  const dir = axis.divideScalar(len)
  const u = perpendicular(dir)
  const w = dir.clone().cross(u).normalize()
  const base = b.vcount
  const vScale = 1 / Math.max(0.35, seg.r0 * 6.28)
  for (let ring = 0; ring < 2; ring++) {
    const c = ring === 0 ? seg.a : seg.b
    const rad = ring === 0 ? seg.r0 : seg.r1
    for (let i = 0; i <= radial; i++) {
      const a = (i / radial) * Math.PI * 2
      const n = u.clone().multiplyScalar(Math.cos(a)).addScaledVector(w, Math.sin(a))
      b.vert(c.clone().addScaledVector(n, rad), n, i / radial, (c.y + ring * 0.001) * vScale, tint)
    }
  }
  const row = radial + 1
  for (let i = 0; i < radial; i++) {
    const a0 = base + i
    const a1 = base + i + 1
    const b0 = base + row + i
    const b1 = base + row + i + 1
    b.idx.push(a0, b0, a1, a1, b0, b1)
  }
}

function addCard(b, center, size, r, crown, flat, tint) {
  const n = flat ? V((r() - 0.5) * 0.5, 1, (r() - 0.5) * 0.5).normalize() : randUnit(r)
  const t = perpendicular(n)
  const q = new T.Quaternion().setFromAxisAngle(n, r() * Math.PI * 2)
  t.applyQuaternion(q)
  const bt = n.clone().cross(t).normalize()
  const hs = size * 0.5
  const base = b.vcount
  const corners = [
    [-1, -1, 0, 0],
    [1, -1, 1, 0],
    [1, 1, 1, 1],
    [-1, 1, 0, 1],
  ]
  for (const [sx, sy, uu, vv] of corners) {
    const p = center.clone().addScaledVector(t, sx * hs).addScaledVector(bt, sy * hs)
    // Volumetric canopy normals: blend card normal toward crown-radial direction
    const radial = p.clone().sub(crown).normalize()
    const nn = flat
      ? V(radial.x * 0.35, 1, radial.z * 0.35).normalize()
      : radial.multiplyScalar(0.78).addScaledVector(n, 0.22).normalize()
    b.vert(p, nn, uu, vv, tint)
  }
  b.idx.push(base, base + 1, base + 2, base, base + 2, base + 3)
}

function addClump(b, center, radius, crown, r, tint) {
  const ico = new T.IcosahedronGeometry(radius, 0)
  const pa = ico.attributes.position
  const base = b.vcount
  for (let i = 0; i < pa.count; i++) {
    const p = V(pa.getX(i), pa.getY(i), pa.getZ(i))
    const k = 0.82 + r() * 0.3
    p.multiplyScalar(k)
    p.y *= 0.8
    const world = p.clone().add(center)
    const n = world.clone().sub(crown).normalize().multiplyScalar(0.6).addScaledVector(p.clone().normalize(), 0.4).normalize()
    b.vert(world, n, 0.5, 0.5, tint)
  }
  for (let i = 0; i < pa.count; i++) b.idx.push(base + i)
  ico.dispose()
}

function crownCenterOf(tips) {
  const c = V()
  for (const t of tips) c.add(t.p)
  return tips.length ? c.divideScalar(tips.length) : c
}

function buildLods(spec, skel, r) {
  const crown = crownCenterOf(skel.tips)
  const maxDepth = skel.segs.reduce((m, s) => Math.max(m, s.depth), 0)
  const barkPlan = [
    { radial: spec.kind === 'bamboo' ? 7 : 9, depth: maxDepth },
    { radial: 6, depth: Math.max(1, maxDepth - 1) },
    { radial: 4, depth: Math.min(1, maxDepth) },
    { radial: 3, depth: 0 },
  ]
  const n0 = spec.cardsPerTip
  const leafPlan = [
    { cards: n0, size: spec.cardSize },
    { cards: Math.max(1, Math.round(n0 / 3.5)), size: spec.cardSize * 1.85 },
    { cards: Math.max(1, Math.round(n0 / 10)), size: spec.cardSize * 3.1, stride: 1 },
  ]
  const lods = []
  for (let lod = 0; lod < 4; lod++) {
    const bark = new GeoBuilder()
    const plan = barkPlan[lod]
    for (const s of skel.segs) {
      if (s.depth > plan.depth) continue
      if (lod >= 2 && s.r0 < 0.03 && s.depth > 0) continue
      addTube(bark, s, plan.radial, s.node ? 0.15 : 0.5)
    }
    const leaf = new GeoBuilder()
    const lr = mulberry(9001 + lod)
    if (lod < 3) {
      const lp = leafPlan[lod]
      const spread = spec.kind === 'conifer' ? 0.45 : spec.kind === 'bamboo' ? 0.4 : 0.75
      for (let i = 0; i < skel.tips.length; i++) {
        const tip = skel.tips[i]
        for (let c = 0; c < lp.cards; c++) {
          const off = randUnit(lr).multiplyScalar(spread * Math.cbrt(lr()) * (lod === 0 ? 1 : 1.25))
          if (tip.flat) off.y *= 0.3
          const center = tip.p.clone().add(off)
          addCard(leaf, center, lp.size * (0.8 + lr() * 0.4), lr, crown, tip.flat, lr())
        }
      }
    } else {
      // Volumetric proxy clumps from spatially binned tips (ultra-lightweight LOD3 silhouette)
      const bins = new Map()
      const cell = spec.kind === 'conifer' ? 2.2 : spec.kind === 'bamboo' ? 2.0 : 2.6
      for (const tip of skel.tips) {
        const key = `${Math.floor(tip.p.x / cell)},${Math.floor(tip.p.y / cell)},${Math.floor(tip.p.z / cell)}`
        const e = bins.get(key) || { c: V(), n: 0 }
        e.c.add(tip.p)
        e.n++
        bins.set(key, e)
      }
      for (const e of bins.values()) {
        const c = e.c.divideScalar(e.n)
        addClump(leaf, c, cell * (0.58 + Math.min(0.36, e.n * 0.025)), crown, lr, lr())
      }
    }
    const barkGeo = bark.build()
    const leafGeo = leaf.build()
    lods.push({
      bark: barkGeo,
      leaf: leafGeo,
      tris: (barkGeo.index.count + leafGeo.index.count) / 3,
    })
  }
  const bounds = new T.Box3()
  for (const s of skel.segs) bounds.expandByPoint(s.a).expandByPoint(s.b)
  for (const t of skel.tips) bounds.expandByPoint(t.p)
  bounds.expandByScalar(spec.cardSize)
  const sphere = bounds.getBoundingSphere(new T.Sphere())
  return { lods, sphere, height: skel.height }
}

// ---------------------------------------------------------------------------
// Materials (one bark + leaf + proxy-leaf material per species; LOD encoded in aSeed integer part)
// ---------------------------------------------------------------------------
function lodTint(lod) {
  return lod
    .lessThan(0.5)
    .select(color(LOD_TINTS[0]), lod.lessThan(1.5).select(color(LOD_TINTS[1]), lod.lessThan(2.5).select(color(LOD_TINTS[2]), color(LOD_TINTS[3]))))
}

function makeMaterials(spec, height, { clockNode, sunNode, daylightNode, windNode }) {
  const seedAttr = attribute('aSeed', 'float')
  const lod = seedAttr.floor()
  const seed = seedAttr.fract()
  const tint = attribute('aTint', 'float')
  const hNorm = positionGeometry.y.div(height).clamp(0, 1.3)
  const windBoost = windNode ? windNode.mul(1.8).add(0.8) : float(1)
  const t = clockNode.mul(0.95).add(seed.mul(6.2831))
  const amp = float(spec.sway * height * 0.18).mul(windBoost)
  const sway = vec3(
    t.sin().mul(0.7).add(t.mul(2.3).sin().mul(0.18)),
    0,
    t.mul(0.73).cos().mul(0.45),
  ).mul(hNorm.mul(hNorm)).mul(amp)
  const flutter = vec3(
    clockNode.mul(5.3).add(positionGeometry.x.mul(3.1)).add(positionGeometry.z.mul(2.3)).sin(),
    clockNode.mul(4.1).add(positionGeometry.y.mul(2.7)).sin().mul(0.6),
    clockNode.mul(4.7).add(positionGeometry.z.mul(3.3)).cos(),
  ).mul(0.022).mul(windBoost)

  const barkTex = barkTextures()
  const bark = new T.MeshStandardNodeMaterial({ roughness: 0.92, normalMap: barkTex.normal })
  const barkRGB = texture(barkTex.map, uv().mul(vec2Like(1, 1))).rgb.mul(color(spec.bark)).mul(1.55).mul(mix(float(1), float(0.7), float(1).sub(tint).mul(0.5)))
  bark.colorNode = vec4(mix(barkRGB, lodTint(lod), naniteViz), 1)
  bark.positionNode = positionLocal.add(sway)

  const leafTex = leafTexture(spec.leaf)
  const leafSample = texture(leafTex, uv())
  const variation = tint.mul(0.65).add(seed.mul(0.45)).clamp(0, 1)
  const leafBase = mix(color(spec.leafA), color(spec.leafB), variation)
  const leafRGB = leafSample.rgb.mul(leafBase).mul(1.35)
  const viewDir = cameraPosition.sub(positionWorld).normalize()
  const backlight = viewDir.negate().dot(sunNode).max(0).pow(3).mul(0.55).add(0.05)

  const leaf = new T.MeshStandardNodeMaterial({ side: T.DoubleSide, alphaTest: 0.45, roughness: 0.74 })
  leaf.colorNode = vec4(mix(leafRGB, lodTint(lod), naniteViz), leafSample.a)
  leaf.normalNode = normalViewGeometry
  leaf.emissiveNode = leafRGB.mul(backlight).mul(daylightNode).mul(naniteViz.oneMinus())
  leaf.positionNode = positionLocal.add(sway).add(flutter.mul(hNorm))

  const proxy = new T.MeshStandardNodeMaterial({ roughness: 0.86 })
  const clumpNoise = mx_noise_float(positionWorld.mul(1.7)).mul(0.5).add(0.5)
  const proxyRGB = leafBase.mul(mix(float(0.55), float(1.0), clumpNoise)).mul(0.8)
  proxy.colorNode = vec4(mix(proxyRGB, lodTint(lod), naniteViz), 1)
  proxy.emissiveNode = proxyRGB.mul(backlight.mul(0.6)).mul(daylightNode).mul(naniteViz.oneMinus())
  proxy.positionNode = positionLocal.add(sway)
  return { bark, leaf, proxy }
}

function vec2Like(x, y) {
  return vec3(x, y, 0).xy
}

// ---------------------------------------------------------------------------
// Forest (clusters + per-frame LOD selection)
// ---------------------------------------------------------------------------
const _frustum = new T.Frustum()
const _projView = new T.Matrix4()
const _sphere = new T.Sphere()
const _obj = new T.Object3D()

export function createNaniteForest({
  parent,
  instances,
  variants = 3,
  seed = 1,
  clockNode,
  sunNode,
  daylightNode,
  windNode = null,
  lodPixels = [165, 64, 20],
  cullPixels = 1.2,
  shadowProxyRange = 125,
  cellSize = 36,
  castShadow = true,
}) {
  const group = new T.Group()
  group.name = 'NaniteForest'
  parent.add(group)

  const usedSpecies = [...new Set(instances.map((i) => i.species))]
  const archetypes = new Map()
  const materialsBySpecies = new Map()

  for (const sid of usedSpecies) {
    const spec = TREE_SPECIES[sid]
    if (!spec) throw new Error(`Unknown tree species: ${sid}`)
    const nVar = spec.kind === 'bamboo' ? 2 : variants
    for (let v = 0; v < nVar; v++) {
      const r = mulberry(seed * 7919 + sid.length * 131 + v * 977 + sid.charCodeAt(0))
      const skel = growSkeleton(spec, r)
      const data = buildLods(spec, skel, r)
      if (!materialsBySpecies.has(sid)) {
        const avgH = (spec.height[0] + spec.height[1]) * 0.5
        materialsBySpecies.set(sid, makeMaterials(spec, avgH, { clockNode, sunNode, daylightNode, windNode }))
      }
      archetypes.set(`${sid}:${v}`, { sid, spec, ...data, items: [], meshes: [], counts: [0, 0, 0, 0], seedArrays: [] })
    }
  }

  // Assign instances to archetypes and spatial clusters
  const cells = new Map()
  const colliders = []
  let index = 0
  for (const inst of instances) {
    const spec = TREE_SPECIES[inst.species]
    const nVar = spec.kind === 'bamboo' ? 2 : variants
    const v = Math.floor(Math.abs(Math.sin(inst.x * 12.9898 + inst.z * 78.233) * 43758.5453) % 1 * nVar)
    const arch = archetypes.get(`${inst.species}:${v}`)
    const s = inst.scale ?? 1
    _obj.position.set(inst.x, inst.y, inst.z)
    _obj.rotation.set(inst.tiltX ?? 0, inst.rotY ?? 0, inst.tiltZ ?? 0)
    _obj.scale.set(s, s * (inst.stretch ?? 1), s)
    _obj.updateMatrix()
    const center = arch.sphere.center.clone().applyMatrix4(_obj.matrix)
    const item = {
      arch,
      m: Float32Array.from(_obj.matrix.elements),
      cx: center.x,
      cy: center.y,
      cz: center.z,
      radius: arch.sphere.radius * s * Math.max(1, inst.stretch ?? 1),
      seed: ((index * 0.61803398875) % 1) * 0.98 + 0.01,
      lod: 3,
    }
    index++
    arch.items.push(item)
    const key = `${Math.floor(inst.x / cellSize)},${Math.floor(inst.z / cellSize)}`
    let cell = cells.get(key)
    if (!cell) {
      cell = { items: [], box: new T.Box3(), sphere: new T.Sphere() }
      cells.set(key, cell)
    }
    cell.items.push(item)
    cell.box.expandByPoint(new T.Vector3(center.x - item.radius, center.y - item.radius, center.z - item.radius))
    cell.box.expandByPoint(new T.Vector3(center.x + item.radius, center.y + item.radius, center.z + item.radius))
    colliders.push({ type: 'circle', x: inst.x, z: inst.z, r: spec.trunkR * s * 1.4 + 0.22, y0: inst.y - 1, y1: inst.y + arch.height * s })
  }
  const cellList = [...cells.values()]
  for (const c of cellList) c.box.getBoundingSphere(c.sphere)

  // Create GPU instance buffers (bark + leaf meshes per LOD share matrices & seeds)
  for (const arch of archetypes.values()) {
    const cap = Math.max(1, arch.items.length)
    const mats = materialsBySpecies.get(arch.sid)
    for (let lod = 0; lod < 4; lod++) {
      const seeds = new Float32Array(cap)
      const seedAttr = new T.InstancedBufferAttribute(seeds, 1)
      seedAttr.setUsage(T.DynamicDrawUsage)
      const { bark, leaf } = arch.lods[lod]
      bark.setAttribute('aSeed', seedAttr)
      leaf.setAttribute('aSeed', seedAttr)
      const barkMesh = new T.InstancedMesh(bark, mats.bark, cap)
      const leafMesh = new T.InstancedMesh(leaf, lod === 3 ? mats.proxy : mats.leaf, cap)
      barkMesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
      leafMesh.instanceMatrix = barkMesh.instanceMatrix
      for (const m of [barkMesh, leafMesh]) {
        m.count = 0
        m.frustumCulled = false
        m.castShadow = castShadow
        m.receiveShadow = true
        group.add(m)
      }
      arch.meshes.push({ bark: barkMesh, leaf: leafMesh, seedAttr })
      arch.seedArrays.push(seeds)
    }
  }

  const stats = { instances: instances.length, visible: 0, triangles: 0, lod: [0, 0, 0, 0], clusters: cellList.length }
  const lastCamPos = new T.Vector3(Infinity, Infinity, Infinity)
  const lastCamDir = new T.Vector3()
  const curCamDir = new T.Vector3()
  let lastViewportH = 0

  function pickLod(px, last) {
    for (let l = 0; l < 3; l++) {
      const t = lodPixels[l] * (last <= l ? 0.86 : 1.14)
      if (px >= t) return l
    }
    return 3
  }

  function update(camera, viewportHeight = 900, force = false) {
    if (!group.visible) return stats
    camera.updateMatrixWorld()
    camera.getWorldDirection(curCamDir)
    // Skip CPU re-binning & GPU instance buffer uploads when camera is stationary!
    if (
      !force &&
      viewportHeight === lastViewportH &&
      camera.position.distanceToSquared(lastCamPos) < 0.06 &&
      curCamDir.dot(lastCamDir) > 0.9992
    ) {
      return stats
    }
    lastCamPos.copy(camera.position)
    lastCamDir.copy(curCamDir)
    lastViewportH = viewportHeight

    _projView.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    _frustum.setFromProjectionMatrix(_projView)
    const projScale = viewportHeight / (2 * Math.tan(T.MathUtils.degToRad(camera.fov ?? 56) * 0.5))
    const cx = camera.position.x
    const cy = camera.position.y
    const cz = camera.position.z
    for (const arch of archetypes.values()) arch.counts.fill(0)
    stats.visible = 0
    stats.triangles = 0
    stats.lod.fill(0)

    for (const cell of cellList) {
      const dCell = Math.hypot(cell.sphere.center.x - cx, cell.sphere.center.y - cy, cell.sphere.center.z - cz) - cell.sphere.radius
      const cellVisible = _frustum.intersectsSphere(cell.sphere)
      if (!cellVisible && dCell > shadowProxyRange) continue
      for (const it of cell.items) {
        const d = Math.max(0.01, Math.hypot(it.cx - cx, it.cy - cy, it.cz - cz))
        let vis = cellVisible
        if (vis) {
          _sphere.center.set(it.cx, it.cy, it.cz)
          _sphere.radius = it.radius
          vis = _frustum.intersectsSphere(_sphere)
        }
        let lod
        if (!vis) {
          if (d - it.radius > shadowProxyRange) continue
          lod = 3
        } else {
          const px = (it.radius * projScale) / d
          if (px < cullPixels) continue
          lod = pickLod(px, it.lod)
          it.lod = lod
          stats.visible++
        }
        const arch = it.arch
        const slot = arch.counts[lod]++
        arch.meshes[lod].bark.instanceMatrix.array.set(it.m, slot * 16)
        arch.seedArrays[lod][slot] = lod + it.seed
        stats.triangles += arch.lods[lod].tris
        stats.lod[lod]++
      }
    }

    for (const arch of archetypes.values()) {
      for (let lod = 0; lod < 4; lod++) {
        const n = arch.counts[lod]
        const { bark, leaf, seedAttr } = arch.meshes[lod]
        bark.count = leaf.count = n
        bark.visible = leaf.visible = n > 0
        if (n > 0) {
          const im = bark.instanceMatrix
          im.clearUpdateRanges()
          im.addUpdateRange(0, n * 16)
          im.needsUpdate = true
          seedAttr.clearUpdateRanges()
          seedAttr.addUpdateRange(0, n)
          seedAttr.needsUpdate = true
        }
      }
    }
    return stats
  }

  // Per-archetype triangle budget for reports/tests
  const lodTriangles = [...archetypes.values()].map((a) => ({ id: `${a.sid}`, tris: a.lods.map((l) => l.tris) }))

  return { group, update, stats, colliders, lodTriangles }
}
