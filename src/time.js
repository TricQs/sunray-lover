export const TIME_PRESETS = [
  { id: 'dawn', label: 'Dawn', hour: 6.12 },
  { id: 'morning', label: 'Morning', hour: 7.75 },
  { id: 'noon', label: 'Noon', hour: 12.4 },
  { id: 'golden', label: 'Golden', hour: 17.28 },
  { id: 'dusk', label: 'Dusk', hour: 18.22 },
  { id: 'night', label: 'Night', hour: 21.5 },
]

export const SPEED_MODES = [
  { id: '1x', label: '1×', hoursPerSec: 24 / (24 * 60) }, // 24 min full day
  { id: '10x', label: '10×', hoursPerSec: 24 / 144 }, // 2.4 min full day
  { id: '60x', label: '60×', hoursPerSec: 24 / 24 }, // 24s full day timelapse!
  { id: 'real', label: 'Real', hoursPerSec: 0 },
]

const wrap24 = (h) => ((h % 24) + 24) % 24

export function localHourNow(date = new Date()) {
  return (
    date.getHours() +
    date.getMinutes() / 60 +
    date.getSeconds() / 3600 +
    date.getMilliseconds() / 3600000
  )
}

export function formatClock(hour, withSeconds = false) {
  const total = Math.floor(wrap24(hour) * 3600 + 1e-4) % 86400
  const hh = Math.floor(total / 3600)
  const mm = Math.floor((total % 3600) / 60)
  const ss = total % 60
  return (withSeconds ? [hh, mm, ss] : [hh, mm])
    .map((n) => String(n).padStart(2, '0'))
    .join(':')
}

export function periodName(hour) {
  const h = wrap24(hour)
  if (h < 5.2 || h >= 19.6) return 'Starlit Night'
  if (h < 6.8) return 'Golden Dawn'
  if (h < 10.5) return 'Crisp Morning'
  if (h < 15.8) return 'High Daylight'
  if (h < 17.95) return 'Golden Hour'
  return 'Violet Twilight'
}

export function createTimeCycle(
  initialHour = 17.22,
  { getNow = () => new Date() } = {},
) {
  let hour = wrap24(initialHour)
  let speedId = '1x'
  let paused = false

  return {
    get hour() {
      return speedId === 'real' ? localHourNow(getNow()) : hour
    },
    get speedId() {
      return speedId
    },
    get paused() {
      return paused
    },
    set paused(v) {
      paused = Boolean(v)
    },
    setSpeed(id) {
      if (!SPEED_MODES.some((s) => s.id === id)) return
      if (speedId === 'real' && id !== 'real') {
        hour = localHourNow(getNow())
      }
      speedId = id
      if (id === 'real') paused = false
    },
    seek(nextHour) {
      hour = wrap24(nextHour)
      if (speedId === 'real') speedId = '1x'
    },
    advance(dt) {
      if (speedId === 'real') return localHourNow(getNow())
      if (!paused) {
        const spec = SPEED_MODES.find((s) => s.id === speedId) || SPEED_MODES[0]
        hour = wrap24(hour + dt * spec.hoursPerSec)
      }
      return hour
    },
  }
}
