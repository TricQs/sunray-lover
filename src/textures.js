import * as T from 'three/webgpu'
import { random } from './config.js'

function makeCanvas(size, draw, { repeat = [1, 1], srgb = true } = {}) {
  if (typeof document === 'undefined') {
    const dummy = new T.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1)
    dummy.needsUpdate = true
    return { tex: dummy, canvas: null }
  }
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const ctx = canvas.getContext('2d')
  draw(ctx, size)
  const tex = new T.CanvasTexture(canvas)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.repeat.set(repeat[0], repeat[1])
  tex.anisotropy = 8
  if (srgb) tex.colorSpace = T.SRGBColorSpace
  tex.needsUpdate = true
  return { tex, canvas }
}

function makeNormalFromCanvas(canvas, repeat = [1, 1], strength = 2.0) {
  if (!canvas || typeof document === 'undefined') {
    const dummy = new T.DataTexture(new Uint8Array([128, 128, 255, 255]), 1, 1)
    dummy.needsUpdate = true
    return dummy
  }
  const s = canvas.width
  const src = canvas.getContext('2d').getImageData(0, 0, s, s).data
  const out = document.createElement('canvas')
  out.width = out.height = s
  const octx = out.getContext('2d')
  const img = octx.createImageData(s, s)
  // Cache luminance once per texel. Wrap the neighbours across tile seams.
  const luminance = new Float32Array(s * s)
  for (let i = 0; i < luminance.length; i++) {
    const k = i * 4
    luminance[i] = (src[k] * 0.299 + src[k + 1] * 0.587 + src[k + 2] * 0.114) / 255
  }
  for (let y = 0; y < s; y++) {
    const above = ((y + s - 1) % s) * s
    const below = ((y + 1) % s) * s
    for (let x = 0; x < s; x++) {
      const row = y * s
      const dx = (luminance[row + (x + 1) % s] - luminance[row + (x + s - 1) % s]) * strength
      const dy = (luminance[below + x] - luminance[above + x]) * strength
      const inv = 1 / Math.sqrt(dx * dx + dy * dy + 1)
      const i = (y * s + x) * 4
      img.data[i] = ((-dx * inv) * 0.5 + 0.5) * 255
      img.data[i + 1] = ((-dy * inv) * 0.5 + 0.5) * 255
      img.data[i + 2] = inv * 255
      img.data[i + 3] = 255
    }
  }
  octx.putImageData(img, 0, 0)
  const tex = new T.CanvasTexture(out)
  tex.wrapS = tex.wrapT = T.RepeatWrapping
  tex.repeat.set(repeat[0], repeat[1])
  tex.anisotropy = 8
  tex.needsUpdate = true
  return tex
}

function makePbrPair(size, draw, { repeat = [1, 1], normalStrength = 2.0 } = {}) {
  const { tex, canvas } = makeCanvas(size, draw, { repeat, srgb: true })
  const normal = makeNormalFromCanvas(canvas, repeat, normalStrength)
  return { map: tex, normal }
}

let cached = null

export function getTextures() {
  if (cached) return cached
  const store = {}
  const lazy = (key, fn) => () => (store[key] ??= fn())

  // 1) Japanese Kawara dark curved clay roof tiles (overlapping concave ribs)
  const getKawara = lazy('kawara', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(101)
      ctx.fillStyle = '#2d3138'
      ctx.fillRect(0, 0, s, s)
      const cols = 10
      const rows = 12
      const cw = s / cols
      const rh = s / rows
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = c * cw
          const y = r * rh
          const g = ctx.createLinearGradient(x, y, x + cw, y)
          const base = 22 + rand() * 8
          g.addColorStop(0, `hsl(215 11% ${base - 6}%)`)
          g.addColorStop(0.28, `hsl(214 10% ${base + 9}%)`)
          g.addColorStop(0.74, `hsl(214 9% ${base + 3}%)`)
          g.addColorStop(1, `hsl(215 12% ${base - 9}%)`)
          ctx.fillStyle = g
          ctx.fillRect(x, y, cw, rh)
          ctx.fillStyle = 'rgba(8,10,14,0.52)'
          ctx.fillRect(x, y + rh - 5, cw, 5)
          ctx.fillStyle = 'rgba(210,222,238,0.1)'
          ctx.fillRect(x + cw * 0.2, y + 2, cw * 0.35, 2.5)
        }
      }
      for (let i = 0; i < 1200; i++) {
        ctx.fillStyle = `rgba(180,190,200,${0.03 + rand() * 0.05})`
        ctx.fillRect(rand() * s, rand() * s, 2 + rand() * 4, 2 + rand() * 4)
      }
    },
    { repeat: [3, 2], normalStrength: 3.2 },
  ))

  // 2) Kyoto Machiya wall (white shikkui lime plaster + dark yakisugi timber lattice & cedar base)
  const getMachiyaWall = lazy('machiyaWall', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(202)
      ctx.fillStyle = '#ece5d6'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 2400; i++) {
        const l = 84 + rand() * 11
        ctx.fillStyle = `hsla(38, 18%, ${l}%, 0.32)`
        ctx.fillRect(rand() * s, rand() * s, 2 + rand() * 7, 2 + rand() * 5)
      }
      const baseTop = s * 0.56
      ctx.fillStyle = '#2d221b'
      ctx.fillRect(0, baseTop, s, s - baseTop)
      const planks = 18
      const pw = s / planks
      for (let p = 0; p < planks; p++) {
        const x = p * pw
        const l = 14 + rand() * 8
        ctx.fillStyle = `hsl(24 22% ${l}%)`
        ctx.fillRect(x + 1.5, baseTop, pw - 2.5, s - baseTop)
        for (let g = 0; g < 8; g++) {
          ctx.fillStyle = `rgba(12,8,5,${0.18 + rand() * 0.22})`
          ctx.fillRect(x + 2 + rand() * (pw - 4), baseTop, 1.5, s - baseTop)
        }
      }
      ctx.fillStyle = '#33241a'
      ctx.fillRect(0, 0, s, 16)
      ctx.fillRect(0, baseTop - 10, s, 14)
      ctx.fillRect(0, 0, 16, s)
      ctx.fillRect(s - 16, 0, 16, s)
      ctx.fillRect(s * 0.5 - 7, 0, 14, baseTop)
      ctx.fillStyle = '#3c2a1d'
      for (let k = 0; k < 7; k++) {
        ctx.fillRect(s * 0.1 + k * (s * 0.045), s * 0.14, 3.5, s * 0.32)
      }
    },
    { repeat: [1, 1], normalStrength: 2.5 },
  ))

  // 3) Japanese Shoji paper sliding screens (albedo + warm glowing dusk/night emissive)
  const getShoji = lazy('shoji', () => {
    const cols = 4
    const rows = 6
    const drawFrame = (ctx, s, bg, bar) => {
      ctx.fillStyle = bg
      ctx.fillRect(0, 0, s, s)
      const cw = s / cols
      const rh = s / rows
      ctx.fillStyle = bar
      ctx.fillRect(0, 0, s, 12)
      ctx.fillRect(0, s - 12, s, 12)
      ctx.fillRect(0, 0, 12, s)
      ctx.fillRect(s - 12, 0, 12, s)
      for (let c = 1; c < cols; c++) ctx.fillRect(c * cw - 3, 0, 6, s)
      for (let r = 1; r < rows; r++) ctx.fillRect(0, r * rh - 3, s, 6)
    }
    const albedo = makePbrPair(
      256,
      (ctx, s) => {
        const rand = random(240)
        drawFrame(ctx, s, '#f2e8d4', '#4d3524')
        for (let i = 0; i < 650; i++) {
          ctx.fillStyle = `rgba(255,244,224,${0.08 + rand() * 0.14})`
          ctx.fillRect(rand() * s, rand() * s, 3 + rand() * 10, 1.5)
        }
        drawFrame(ctx, s, 'rgba(0,0,0,0)', '#4d3524')
      },
      { repeat: [1, 1], normalStrength: 1.8 },
    )
    const { tex: emissive } = makeCanvas(
      256,
      (ctx, s) => {
        const g = ctx.createRadialGradient(s * 0.5, s * 0.55, s * 0.08, s * 0.5, s * 0.55, s * 0.72)
        g.addColorStop(0, '#ffd894')
        g.addColorStop(0.7, '#f2aa55')
        g.addColorStop(1, '#c97b32')
        drawFrame(ctx, s, g, '#000000')
      },
      { repeat: [1, 1], srgb: true },
    )
    return { map: albedo.map, normal: albedo.normal, emissive }
  })

  // 4) Traditional Tatami woven igusa rush mats with dark indigo/forest brocade borders (heri)
  const getTatami = lazy('tatami', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(260)
      ctx.fillStyle = '#c8be8d'
      ctx.fillRect(0, 0, s, s)
      const drawWeave = (x, y, w, h, horizontal) => {
        ctx.fillStyle = horizontal ? '#cabf8d' : '#c2b886'
        ctx.fillRect(x, y, w, h)
        const step = 3
        if (horizontal) {
          for (let yy = y; yy < y + h; yy += step) {
            const l = 61 + rand() * 8
            ctx.fillStyle = `hsla(52, 32%, ${l}%, 0.48)`
            ctx.fillRect(x, yy, w, 1.5)
          }
        } else {
          for (let xx = x; xx < x + w; xx += step) {
            const l = 59 + rand() * 8
            ctx.fillStyle = `hsla(50, 30%, ${l}%, 0.48)`
            ctx.fillRect(xx, y, 1.5, h)
          }
        }
        ctx.strokeStyle = '#26323c'
        ctx.lineWidth = 10
        ctx.strokeRect(x + 5, y + 5, w - 10, h - 10)
        ctx.strokeStyle = '#4e5d64'
        ctx.lineWidth = 1.5
        ctx.strokeRect(x + 9, y + 9, w - 18, h - 18)
      }
      drawWeave(0, 0, s * 0.5, s, true)
      drawWeave(s * 0.5, 0, s * 0.5, s * 0.5, false)
      drawWeave(s * 0.5, s * 0.5, s * 0.5, s * 0.5, false)
    },
    { repeat: [3, 2], normalStrength: 2.0 },
  ))

  // 5) Hinoki Japanese pale golden cypress wood paneling
  const getHinoki = lazy('hinoki', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(280)
      ctx.fillStyle = '#d4b183'
      ctx.fillRect(0, 0, s, s)
      const boards = 10
      const bw = s / boards
      for (let b = 0; b < boards; b++) {
        const x = b * bw
        const l = 64 + rand() * 9
        ctx.fillStyle = `hsl(${33 + rand() * 5} 45% ${l}%)`
        ctx.fillRect(x, 0, bw - 2, s)
        for (let g = 0; g < 16; g++) {
          ctx.fillStyle = `rgba(110,72,34,${0.05 + rand() * 0.1})`
          ctx.fillRect(x + rand() * (bw - 3), 0, 1.5 + rand() * 2, s)
        }
        ctx.fillStyle = 'rgba(72,46,20,0.45)'
        ctx.fillRect(x + bw - 2, 0, 2, s)
      }
    },
    { repeat: [3, 2], normalStrength: 1.9 },
  ))

  // 6) Yakisugi charred dark Japanese cedar planks
  const getYakisugi = lazy('yakisugi', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(295)
      ctx.fillStyle = '#33251d'
      ctx.fillRect(0, 0, s, s)
      const rows = 8
      const rh = s / rows
      for (let r = 0; r < rows; r++) {
        const y = r * rh
        const l = 16 + rand() * 8
        ctx.fillStyle = `hsl(${24 + rand() * 6} 24% ${l}%)`
        ctx.fillRect(0, y, s, rh - 2)
        for (let g = 0; g < 14; g++) {
          ctx.fillStyle = `rgba(10,6,4,${0.18 + rand() * 0.22})`
          ctx.fillRect(0, y + rand() * rh, s, 1.6)
        }
        ctx.fillStyle = 'rgba(12,7,4,0.62)'
        ctx.fillRect(0, y + rh - 2, s, 2)
      }
    },
    { repeat: [3, 3], normalStrength: 2.6 },
  ))

  // 7) Kyoto mossy granite flagstone path (ishidatami)
  const getJpStone = lazy('jpStone', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(303)
      ctx.fillStyle = '#47523a'
      ctx.fillRect(0, 0, s, s)
      const rows = 8
      const cols = 4
      const rh = s / rows
      const cw = s / cols
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= cols; c++) {
          const x = (c + (r % 2) * 0.45) * cw
          const y = r * rh
          const l = 48 + rand() * 18
          ctx.fillStyle = `hsl(${36 + rand() * 10} ${7 + rand() * 8}% ${l}%)`
          ctx.beginPath()
          ctx.roundRect(x + 4, y + 4, cw - 8, rh - 8, 6)
          ctx.fill()
          for (let sp = 0; sp < 14; sp++) {
            ctx.fillStyle = `rgba(40,42,40,${0.08 + rand() * 0.12})`
            ctx.fillRect(x + 7 + rand() * (cw - 14), y + 7 + rand() * (rh - 14), 3, 3)
          }
        }
      }
    },
    { repeat: [3, 18], normalStrength: 3.1 },
  ))

  // 8) Dark volcanic Onsen slate stone tiles
  const getSlateTile = lazy('slateTile', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(340)
      ctx.fillStyle = '#252a30'
      ctx.fillRect(0, 0, s, s)
      const n = 4
      const step = s / n
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const x = c * step
          const y = r * step
          const l = 24 + rand() * 9
          ctx.fillStyle = `hsl(210 10% ${l}%)`
          ctx.fillRect(x + 3, y + 3, step - 6, step - 6)
          for (let v = 0; v < 12; v++) {
            ctx.fillStyle = `rgba(175,185,198,${0.04 + rand() * 0.06})`
            ctx.fillRect(x + 6 + rand() * (step - 24), y + 6 + rand() * (step - 12), 14 + rand() * 20, 2)
          }
        }
      }
    },
    { repeat: [4, 4], normalStrength: 2.2 },
  ))

  // 9) Modern Glass & Limestone Skyscrapers
  const buildSkyscraperPair = (seed, style) => {
    const rand = random(seed)
    const cols = style === 'glass' ? 12 : 8
    const rows = style === 'glass' ? 24 : 18
    const litGrid = Array.from({ length: rows * cols }, () => rand())

    const pbr = makePbrPair(
      512,
      (ctx, s) => {
        ctx.fillStyle = style === 'glass' ? '#202e3a' : '#857c70'
        ctx.fillRect(0, 0, s, s)
        const cw = s / cols
        const rh = s / rows
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const x = c * cw
            const y = r * rh
            const v = litGrid[r * cols + c]
            if (style === 'glass') {
              const g = ctx.createLinearGradient(x, y, x, y + rh)
              const hue = 202 + (v - 0.5) * 14
              g.addColorStop(0, `hsl(${hue} 30% ${26 + v * 18}%)`)
              g.addColorStop(0.55, `hsl(${hue} 26% ${18 + v * 12}%)`)
              g.addColorStop(1, `hsl(${hue} 22% ${12 + v * 9}%)`)
              ctx.fillStyle = g
              ctx.fillRect(x + 2, y + 3, cw - 4, rh - 6)
              ctx.fillStyle = '#475968'
              ctx.fillRect(x, y, cw, 4)
              ctx.fillStyle = '#18222b'
              ctx.fillRect(x, y, 2.4, rh)
            } else {
              ctx.fillStyle = `hsl(34 13% ${55 + v * 11}%)`
              ctx.fillRect(x, y, cw, rh)
              ctx.fillStyle = 'rgba(255,248,236,0.16)'
              ctx.fillRect(x, y, cw, 3)
              ctx.fillStyle = `hsl(208 22% ${15 + v * 11}%)`
              ctx.fillRect(x + cw * 0.16, y + rh * 0.19, cw * 0.68, rh * 0.64)
              ctx.fillStyle = 'rgba(255,245,230,0.2)'
              ctx.fillRect(x + cw * 0.16, y + rh * 0.83, cw * 0.68, 2.5)
            }
          }
        }
      },
      { repeat: [1, 1], normalStrength: 2.6 },
    )

    const { tex: emissive } = makeCanvas(
      512,
      (ctx, s) => {
        ctx.fillStyle = '#000000'
        ctx.fillRect(0, 0, s, s)
        const cw = s / cols
        const rh = s / rows
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const v = litGrid[r * cols + c]
            if (v < 0.6) continue
            const x = c * cw
            const y = r * rh
            ctx.fillStyle = v > 0.82 ? '#ffc875' : '#ffe3b2'
            if (style === 'glass') {
              ctx.fillRect(x + 3, y + 4, cw - 6, rh - 8)
            } else {
              ctx.fillRect(x + cw * 0.18, y + rh * 0.21, cw * 0.64, rh * 0.6)
            }
          }
        }
      },
      { repeat: [1, 1], srgb: true },
    )

    return { albedo: pbr.map, normal: pbr.normal, emissive }
  }
  const getGlassTower = lazy('glassTower', () => buildSkyscraperPair(404, 'glass'))
  const getStoneTower = lazy('stoneTower', () => buildSkyscraperPair(505, 'stone'))

  // 10) Urban boulevard asphalt
  const getAsphalt = lazy('asphalt', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(606)
      ctx.fillStyle = '#2b2f35'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 6500; i++) {
        const g = 32 + rand() * 34
        ctx.fillStyle = `rgb(${g},${g + 1},${g + 3})`
        ctx.fillRect(rand() * s, rand() * s, 2.5, 2.5)
      }
      ctx.fillStyle = 'rgba(18,20,24,0.22)'
      ctx.fillRect(s * 0.22, 0, s * 0.14, s)
      ctx.fillRect(s * 0.64, 0, s * 0.14, s)
      ctx.fillStyle = 'rgba(225,188,108,0.68)'
      ctx.fillRect(s * 0.484, 0, 5, s)
      ctx.fillRect(s * 0.506, 0, 5, s)
      ctx.fillStyle = 'rgba(228,232,238,0.45)'
      ctx.fillRect(16, 0, 5, s)
      ctx.fillRect(s - 21, 0, 5, s)
    },
    { repeat: [1, 18], normalStrength: 1.7 },
  ))

  // 11) Warm honey-oak hardwood planks
  const getHardwood = lazy('hardwood', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(808)
      ctx.fillStyle = '#7e5534'
      ctx.fillRect(0, 0, s, s)
      const rows = 8
      const rh = s / rows
      for (let r = 0; r < rows; r++) {
        const y = r * rh
        const offset = (r % 2) * (s * 0.42)
        for (let p = -1; p < 3; p++) {
          const x = p * (s * 0.6) + offset
          const w = s * 0.6
          const l = 34 + rand() * 11
          const h = 26 + rand() * 7
          ctx.fillStyle = `hsl(${h} 44% ${l}%)`
          ctx.fillRect(x, y, w - 2.5, rh - 2.5)
          for (let g = 0; g < 12; g++) {
            ctx.fillStyle = `rgba(38,20,8,${0.08 + rand() * 0.12})`
            ctx.fillRect(x, y + rand() * (rh - 3), w - 3, 1.8)
          }
          ctx.fillStyle = 'rgba(24,13,5,0.52)'
          ctx.fillRect(x, y + rh - 2.5, w, 2.5)
          ctx.fillRect(x + w - 2.5, y, 2.5, rh)
        }
      }
    },
    { repeat: [4, 4], normalStrength: 2.3 },
  ))

  // 12) Aged rustic pine attic floorboards
  const getAtticWood = lazy('atticWood', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(909)
      ctx.fillStyle = '#5c4430'
      ctx.fillRect(0, 0, s, s)
      const rows = 7
      const rh = s / rows
      for (let r = 0; r < rows; r++) {
        const y = r * rh
        const l = 25 + rand() * 10
        ctx.fillStyle = `hsl(${28 + rand() * 6} 28% ${l}%)`
        ctx.fillRect(0, y, s, rh - 3)
        for (let g = 0; g < 16; g++) {
          ctx.fillStyle = `rgba(20,12,6,${0.12 + rand() * 0.14})`
          ctx.fillRect(0, y + rand() * rh, s, 2)
        }
        ctx.fillStyle = 'rgba(18,10,5,0.58)'
        ctx.fillRect(0, y + rh - 3, s, 3)
      }
    },
    { repeat: [4, 4], normalStrength: 2.5 },
  ))

  // 13) Warm Japanese shikkui lime plaster wall
  const getPlaster = lazy('plaster', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(1313)
      ctx.fillStyle = '#ebe2d0'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 3200; i++) {
        const l = 82 + rand() * 11
        ctx.fillStyle = `hsla(37, 22%, ${l}%, 0.28)`
        ctx.fillRect(rand() * s, rand() * s, 3 + rand() * 10, 2 + rand() * 8)
      }
    },
    { repeat: [3, 2], normalStrength: 1.4 },
  ))

  // 14) Architectural poured concrete
  const getConcrete = lazy('concrete', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(1212)
      ctx.fillStyle = '#686b6e'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 4000; i++) {
        const g = 78 + rand() * 44
        ctx.fillStyle = `rgba(${g},${g + 1},${g + 2},0.24)`
        ctx.fillRect(rand() * s, rand() * s, 2 + rand() * 8, 2 + rand() * 8)
      }
      ctx.fillStyle = 'rgba(30,32,35,0.32)'
      ctx.fillRect(0, s * 0.5, s, 3)
      ctx.fillRect(s * 0.5, 0, 3, s)
    },
    { repeat: [4, 4], normalStrength: 2.0 },
  ))

  // 15) Weathered warm brick
  const getBrick = lazy('brick', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(1111)
      ctx.fillStyle = '#7e776e'
      ctx.fillRect(0, 0, s, s)
      const rows = 10
      const cols = 4
      const rh = s / rows
      const cw = s / cols
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= cols; c++) {
          const x = (c + (r % 2) * 0.5) * cw
          const y = r * rh
          const h = 10 + rand() * 12
          const l = 30 + rand() * 14
          ctx.fillStyle = `hsl(${h} 36% ${l}%)`
          ctx.fillRect(x + 3, y + 3, cw - 6, rh - 6)
        }
      }
    },
    { repeat: [4, 2], normalStrength: 2.8 },
  ))

  // 16) Woven textile rug
  const getRug = lazy('rug', () => makePbrPair(
    256,
    (ctx, s) => {
      const rand = random(1414)
      ctx.fillStyle = '#cec0a8'
      ctx.fillRect(0, 0, s, s)
      for (let y = 0; y < s; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? 'rgba(65,78,94,0.2)' : 'rgba(250,244,232,0.2)'
        ctx.fillRect(0, y, s, 2)
      }
      for (let i = 0; i < 650; i++) {
        ctx.fillStyle = `rgba(82,66,52,${0.08 + rand() * 0.14})`
        ctx.fillRect(rand() * s, rand() * s, 4, 2)
      }
      ctx.strokeStyle = '#334658'
      ctx.lineWidth = 10
      ctx.strokeRect(16, 16, s - 32, s - 32)
    },
    { repeat: [1, 1], normalStrength: 1.6 },
  ))

  // 17) Alpine rock / granite
  const getGranite = lazy('granite', () => makePbrPair(
    512,
    (ctx, s) => {
      const rand = random(1515)
      ctx.fillStyle = '#6f6c66'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 4500; i++) {
        const l = 32 + rand() * 34
        ctx.fillStyle = `hsla(${30 + rand() * 15}, 8%, ${l}%, 0.35)`
        ctx.fillRect(rand() * s, rand() * s, 4 + rand() * 18, 2 + rand() * 8)
      }
      for (let c = 0; c < 48; c++) {
        ctx.strokeStyle = 'rgba(24,22,20,0.42)'
        ctx.lineWidth = 1 + rand() * 2.5
        ctx.beginPath()
        const sx = rand() * s
        const sy = rand() * s
        ctx.moveTo(sx, sy)
        ctx.lineTo(sx + (rand() - 0.5) * 90, sy + (rand() - 0.5) * 35)
        ctx.stroke()
      }
      // Mineral flecks affect both colour and relief, baked once at the existing resolution.
      const pixels = ctx.getImageData(0, 0, s, s)
      const data = pixels.data
      for (let k = 0; k < data.length; k += 4) {
        const grain = (rand() - 0.5) * 13 + (rand() > 0.98 ? 22 : 0)
        data[k] += grain
        data[k + 1] += grain
        data[k + 2] += grain
      }
      ctx.putImageData(pixels, 0, 0)
    },
    { repeat: [6, 6], normalStrength: 3.0 },
  ))

  cached = {
    get kawara() { return getKawara() },
    get machiyaWall() { return getMachiyaWall() },
    get shoji() { return getShoji() },
    get tatami() { return getTatami() },
    get hinoki() { return getHinoki() },
    get yakisugi() { return getYakisugi() },
    get jpStone() { return getJpStone() },
    get slateTile() { return getSlateTile() },
    get glassTower() { return getGlassTower() },
    get stoneTower() { return getStoneTower() },
    get asphalt() { return getAsphalt() },
    get hardwood() { return getHardwood() },
    get atticWood() { return getAtticWood() },
    get plaster() { return getPlaster() },
    get concrete() { return getConcrete() },
    get brick() { return getBrick() },
    get rug() { return getRug() },
    get granite() { return getGranite() },
    get roof() { return getKawara().map },
    get villageWall() { return getMachiyaWall().map },
    get cobble() { return getJpStone().map },
    get tile() { return getSlateTile().map },
  }
  return cached
}
