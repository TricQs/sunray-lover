import * as T from 'three/webgpu'
import { random } from './config.js'

function makeCanvasTexture(size, draw, { repeat = [1, 1], srgb = true } = {}) {
  if (typeof document === 'undefined') {
    const dummy = new T.DataTexture(new Uint8Array([180, 180, 180, 255]), 1, 1)
    dummy.needsUpdate = true
    return dummy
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
  return tex
}

let cached = null

export function getTextures() {
  if (cached) return cached

  // 1) Terracotta roof tiles (overlapping curved Mediterranean / alpine village shingles)
  const roof = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(101)
      ctx.fillStyle = '#8b432b'
      ctx.fillRect(0, 0, s, s)
      const rows = 10,
        cols = 8
      const rh = s / rows,
        cw = s / cols
      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const x = ((c + (r % 2) * 0.5) * cw) % s
          const y = r * rh
          const hue = 12 + rand() * 11
          const light = 31 + rand() * 14
          ctx.fillStyle = `hsl(${hue} 48% ${light}%)`
          ctx.fillRect(x, y, cw - 1.5, rh - 1.5)
          ctx.fillStyle = 'rgba(20,10,6,0.28)'
          ctx.fillRect(x, y + rh - 3.5, cw, 3.5)
          ctx.fillStyle = 'rgba(255,220,185,0.12)'
          ctx.fillRect(x + 2, y + 1, cw - 5, 2)
        }
      }
    },
    { repeat: [2, 2] },
  )

  // 2) Rustic village timber-framed stucco & stone masonry wall
  const villageWall = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(202)
      ctx.fillStyle = '#d7ccb8'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 1800; i++) {
        const l = 68 + rand() * 18
        ctx.fillStyle = `hsla(36, 22%, ${l}%, 0.28)`
        ctx.fillRect(rand() * s, rand() * s, 2 + rand() * 7, 2 + rand() * 5)
      }
      // Stone plinth base
      ctx.fillStyle = '#6c665c'
      ctx.fillRect(0, s * 0.76, s, s * 0.24)
      for (let i = 0; i < 36; i++) {
        ctx.fillStyle = `hsl(34 8% ${36 + rand() * 18}%)`
        ctx.fillRect(rand() * s, s * 0.76 + rand() * s * 0.22, 16 + rand() * 18, 10 + rand() * 9)
      }
      // Dark weathered timber beams
      ctx.fillStyle = '#473325'
      ctx.fillRect(0, 0, s, 10)
      ctx.fillRect(0, s * 0.73, s, 10)
      ctx.fillRect(0, 0, 10, s)
      ctx.fillRect(s - 10, 0, 10, s)
      ctx.fillRect(s * 0.48, 0, 9, s * 0.76)
    },
    { repeat: [1, 1] },
  )

  // 3) Rustic stone bridge / cobblestone lane
  const cobble = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(303)
      ctx.fillStyle = '#534e46'
      ctx.fillRect(0, 0, s, s)
      for (let r = 0; r < 12; r++) {
        for (let c = 0; c < 8; c++) {
          const w = s / 8
          const h = s / 12
          const x = ((c + (r % 2) * 0.5) * w) % s
          const y = r * h
          ctx.fillStyle = `hsl(${32 + rand() * 12} ${10 + rand() * 10}% ${42 + rand() * 18}%)`
          ctx.beginPath()
          ctx.roundRect(x + 1.5, y + 1.5, w - 3, h - 3, 4)
          ctx.fill()
        }
      }
    },
    { repeat: [4, 16] },
  )

  // 4) Modern glass curtain-wall skyscraper facade (albedo + evening warm emissive)
  const buildSkyscraperPair = (seed, style) => {
    const rand = random(seed)
    const cols = style === 'glass' ? 12 : 8
    const rows = style === 'glass' ? 24 : 18
    const litGrid = Array.from({ length: rows * cols }, () => rand())

    const albedo = makeCanvasTexture(
      512,
      (ctx, s) => {
        ctx.fillStyle = style === 'glass' ? '#23313d' : '#7b746a'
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
              const hue = 200 + (v - 0.5) * 14
              g.addColorStop(0, `hsl(${hue} 28% ${24 + v * 16}%)`)
              g.addColorStop(1, `hsl(${hue} 24% ${14 + v * 10}%)`)
              ctx.fillStyle = g
              ctx.fillRect(x + 2, y + 3, cw - 4, rh - 6)
              // Metallic spandrel band
              ctx.fillStyle = '#3c4c59'
              ctx.fillRect(x, y, cw, 3.5)
              ctx.fillStyle = '#1b2630'
              ctx.fillRect(x, y, 2.2, rh)
            } else {
              // Warm concrete / Art-Deco limestone piers + deeply recessed dark windows
              ctx.fillStyle = `hsl(34 11% ${52 + v * 10}%)`
              ctx.fillRect(x, y, cw, rh)
              ctx.fillStyle = `hsl(208 22% ${16 + v * 11}%)`
              ctx.fillRect(x + cw * 0.17, y + rh * 0.2, cw * 0.66, rh * 0.64)
              ctx.fillStyle = 'rgba(255,245,230,0.14)'
              ctx.fillRect(x + cw * 0.17, y + rh * 0.84, cw * 0.66, 2.5)
            }
          }
        }
      },
      { repeat: [1, 1] },
    )

    const emissive = makeCanvasTexture(
      512,
      (ctx, s) => {
        ctx.fillStyle = '#000000'
        ctx.fillRect(0, 0, s, s)
        const cw = s / cols
        const rh = s / rows
        for (let r = 0; r < rows; r++) {
          for (let c = 0; c < cols; c++) {
            const v = litGrid[r * cols + c]
            if (v < 0.62) continue
            const x = c * cw
            const y = r * rh
            const warm = v > 0.8 ? '#ffcf86' : '#ffe4b5'
            ctx.fillStyle = warm
            if (style === 'glass') {
              ctx.fillRect(x + 3, y + 4, cw - 6, rh - 8)
            } else {
              ctx.fillRect(x + cw * 0.19, y + rh * 0.22, cw * 0.62, rh * 0.6)
            }
          }
        }
      },
      { repeat: [1, 1] },
    )

    return { albedo, emissive }
  }

  const glassTower = buildSkyscraperPair(404, 'glass')
  const stoneTower = buildSkyscraperPair(505, 'stone')

  // 5) Urban boulevard asphalt road with crisp lanes
  const asphalt = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(606)
      ctx.fillStyle = '#2d3136'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 2400; i++) {
        const g = 34 + rand() * 26
        ctx.fillStyle = `rgb(${g},${g + 1},${g + 3})`
        ctx.fillRect(rand() * s, rand() * s, 2, 2)
      }
      // Subtle center double-gold line & edge markings
      ctx.fillStyle = 'rgba(220,185,110,0.58)'
      ctx.fillRect(s * 0.485, 0, 3, s)
      ctx.fillRect(s * 0.508, 0, 3, s)
      ctx.fillStyle = 'rgba(225,230,235,0.4)'
      ctx.fillRect(10, 0, 3, s)
      ctx.fillRect(s - 13, 0, 3, s)
    },
    { repeat: [1, 18] },
  )

  // 6) Layered alpine pine / oak foliage sprite
  const foliage = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(707)
      ctx.clearRect(0, 0, s, s)
      for (let i = 0; i < 210; i++) {
        const a = rand() * Math.PI * 2
        const r = Math.sqrt(rand()) * (s * 0.42)
        const x = s / 2 + Math.cos(a) * r
        const y = s / 2 + Math.sin(a) * r
        const hue = 96 + rand() * 26
        const light = 22 + rand() * 26
        ctx.fillStyle = `hsl(${hue} 34% ${light}%)`
        ctx.beginPath()
        ctx.ellipse(x, y, 5 + rand() * 10, 8 + rand() * 14, a, 0, Math.PI * 2)
        ctx.fill()
      }
    },
    { repeat: [1, 1] },
  )

  // 7) Warm honey-oak hardwood floorboards (Living Room & Bedroom)
  const hardwood = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(808)
      ctx.fillStyle = '#7b5333'
      ctx.fillRect(0, 0, s, s)
      const rows = 8
      const rh = s / rows
      for (let r = 0; r < rows; r++) {
        const y = r * rh
        const offset = (r % 2) * (s * 0.42)
        for (let p = -1; p < 3; p++) {
          const x = p * (s * 0.6) + offset
          const w = s * 0.6
          const l = 33 + rand() * 11
          const h = 25 + rand() * 7
          ctx.fillStyle = `hsl(${h} 42% ${l}%)`
          ctx.fillRect(x, y, w - 1.5, rh - 1.5)
          // Fine wood grain streaks
          for (let g = 0; g < 6; g++) {
            ctx.fillStyle = `rgba(38,20,8,${0.08 + rand() * 0.12})`
            ctx.fillRect(x, y + rand() * (rh - 2), w - 2, 1.2)
          }
          // Plank seam
          ctx.fillStyle = 'rgba(26,14,6,0.48)'
          ctx.fillRect(x, y + rh - 1.5, w, 1.5)
          ctx.fillRect(x + w - 1.5, y, 1.5, rh)
        }
      }
    },
    { repeat: [5, 5] },
  )

  // 8) Aged dusty pine wide planks (Attic)
  const atticWood = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(909)
      ctx.fillStyle = '#56412f'
      ctx.fillRect(0, 0, s, s)
      const rows = 6
      const rh = s / rows
      for (let r = 0; r < rows; r++) {
        const y = r * rh
        const l = 22 + rand() * 10
        ctx.fillStyle = `hsl(${28 + rand() * 6} 26% ${l}%)`
        ctx.fillRect(0, y, s, rh - 2)
        for (let g = 0; g < 9; g++) {
          ctx.fillStyle = `rgba(20,12,6,${0.12 + rand() * 0.14})`
          ctx.fillRect(0, y + rand() * rh, s, 1.5)
        }
        ctx.fillStyle = 'rgba(18,10,5,0.58)'
        ctx.fillRect(0, y + rh - 2, s, 2)
      }
    },
    { repeat: [5, 5] },
  )

  // 9) Travertine / porcelain bathroom tile with crisp grout
  const tile = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(1010)
      ctx.fillStyle = '#b9b4aa'
      ctx.fillRect(0, 0, s, s)
      const n = 4
      const step = s / n
      for (let r = 0; r < n; r++) {
        for (let c = 0; c < n; c++) {
          const x = c * step
          const y = r * step
          const l = 77 + rand() * 7
          ctx.fillStyle = `hsl(36 14% ${l}%)`
          ctx.fillRect(x + 2, y + 2, step - 4, step - 4)
          for (let m = 0; m < 8; m++) {
            ctx.fillStyle = `rgba(145,134,118,${0.06 + rand() * 0.08})`
            ctx.fillRect(x + 4 + rand() * (step - 16), y + 4 + rand() * (step - 10), 10 + rand() * 14, 2)
          }
        }
      }
    },
    { repeat: [4, 4] },
  )

  // 10) Weathered cellar brick (Basement accent walls)
  const brick = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(1111)
      ctx.fillStyle = '#736d65'
      ctx.fillRect(0, 0, s, s)
      const rows = 10
      const cols = 4
      const rh = s / rows
      const cw = s / cols
      for (let r = 0; r < rows; r++) {
        for (let c = -1; c <= cols; c++) {
          const x = (c + (r % 2) * 0.5) * cw
          const y = r * rh
          const h = 8 + rand() * 12
          const l = 26 + rand() * 14
          ctx.fillStyle = `hsl(${h} 36% ${l}%)`
          ctx.fillRect(x + 2, y + 2, cw - 4, rh - 4)
        }
      }
    },
    { repeat: [4, 2] },
  )

  // 11) Architectural raw poured concrete (Basement floor & walls)
  const concrete = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(1212)
      ctx.fillStyle = '#5c5e60'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 2200; i++) {
        const g = 72 + rand() * 38
        ctx.fillStyle = `rgba(${g},${g + 1},${g + 2},0.22)`
        ctx.fillRect(rand() * s, rand() * s, 2 + rand() * 6, 2 + rand() * 6)
      }
      ctx.fillStyle = 'rgba(30,32,35,0.28)'
      ctx.fillRect(0, s * 0.5, s, 2)
      ctx.fillRect(s * 0.5, 0, 2, s)
    },
    { repeat: [5, 5] },
  )

  // 12) Warm cream lime plaster interior walls
  const plaster = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(1313)
      ctx.fillStyle = '#e5dccb'
      ctx.fillRect(0, 0, s, s)
      for (let i = 0; i < 1600; i++) {
        const l = 81 + rand() * 11
        ctx.fillStyle = `hsla(36, 22%, ${l}%, 0.25)`
        ctx.fillRect(rand() * s, rand() * s, 3 + rand() * 8, 3 + rand() * 8)
      }
    },
    { repeat: [3, 2] },
  )

  // 13) Cozy woven textile rug
  const rug = makeCanvasTexture(
    256,
    (ctx, s) => {
      const rand = random(1414)
      ctx.fillStyle = '#c5b49b'
      ctx.fillRect(0, 0, s, s)
      for (let y = 0; y < s; y += 4) {
        ctx.fillStyle = y % 8 === 0 ? 'rgba(130,96,64,0.22)' : 'rgba(250,242,230,0.18)'
        ctx.fillRect(0, y, s, 2)
      }
      for (let i = 0; i < 600; i++) {
        ctx.fillStyle = `rgba(92,72,54,${0.08 + rand() * 0.14})`
        ctx.fillRect(rand() * s, rand() * s, 4, 2)
      }
      ctx.strokeStyle = '#6c523b'
      ctx.lineWidth = 10
      ctx.strokeRect(16, 16, s - 32, s - 32)
    },
    { repeat: [1, 1] },
  )

  cached = {
    roof,
    villageWall,
    cobble,
    glassTower,
    stoneTower,
    asphalt,
    foliage,
    hardwood,
    atticWood,
    tile,
    brick,
    concrete,
    plaster,
    rug,
  }
  return cached
}
