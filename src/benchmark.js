/**
 * RDR2-style 60-second Cinematic Benchmark engine.
 * - Samples per-frame render deltas after a brief 0.5s warmup (avoids initial transition spike)
 * - Computes exact Average FPS (frames / measuredSeconds), Min FPS, Max FPS, 1% Low FPS, and Avg Frame Time (ms)
 * - Zero runtime overhead when idle
 */
export function createBenchmark({ defaultDuration = 60 } = {}) {
  const WARMUP_SECONDS = 0.5
  let running = false
  let duration = defaultDuration
  let elapsed = 0
  let measuredTime = 0
  let frameTimes = []
  let smoothedFps = 0
  let minFps = Infinity
  let maxFps = 0
  let meta = null
  let onFinish = null

  function start({ durationSec = defaultDuration, context = {}, onComplete } = {}) {
    running = true
    duration = Math.max(1, Number(durationSec) || defaultDuration)
    elapsed = 0
    measuredTime = 0
    frameTimes = []
    smoothedFps = 0
    minFps = Infinity
    maxFps = 0
    meta = context
    onFinish = onComplete || null
  }

  function stop() {
    if (!running) return null
    running = false
    onFinish = null
    return null
  }

  function computeSummary() {
    const count = frameTimes.length
    if (count === 0 || measuredTime <= 0) {
      return {
        avgFps: 0,
        minFps: 0,
        maxFps: 0,
        low1Fps: 0,
        avgMs: 0,
        frames: 0,
        duration: elapsed,
        meta,
      }
    }

    const avgFps = count / measuredTime
    const avgMs = (measuredTime * 1000) / count

    // 1% Low FPS: average of the slowest 1% frame times (industry standard alongside Min/Max)
    const sortedDesc = [...frameTimes].sort((a, b) => b - a)
    const lowCount = Math.max(1, Math.ceil(count * 0.01))
    let lowSum = 0
    for (let i = 0; i < lowCount; i++) lowSum += sortedDesc[i]
    const low1Fps = lowCount / lowSum

    return {
      avgFps: Math.round(avgFps * 10) / 10,
      minFps: Math.round((Number.isFinite(minFps) ? minFps : avgFps) * 10) / 10,
      maxFps: Math.round(maxFps * 10) / 10,
      low1Fps: Math.round(low1Fps * 10) / 10,
      avgMs: Math.round(avgMs * 10) / 10,
      frames: count,
      duration: Math.round(elapsed * 10) / 10,
      meta,
    }
  }

  function sample(rawDt) {
    if (!running) return null
    const dt = Math.max(0.0005, Math.min(0.25, rawDt))
    elapsed += dt

    if (elapsed > WARMUP_SECONDS) {
      frameTimes.push(dt)
      measuredTime += dt
      const instFps = 1 / dt
      smoothedFps = smoothedFps === 0 ? instFps : smoothedFps * 0.85 + instFps * 0.15
      if (instFps < minFps) minFps = instFps
      if (instFps > maxFps) maxFps = instFps
    }

    if (elapsed >= duration) {
      running = false
      const result = computeSummary()
      const cb = onFinish
      onFinish = null
      cb?.(result)
      return result
    }
    return null
  }

  function getProgress() {
    const count = frameTimes.length
    const avg = count > 0 && measuredTime > 0 ? count / measuredTime : 0
    return {
      running,
      elapsed: Math.min(elapsed, duration),
      duration,
      ratio: Math.min(1, elapsed / duration),
      fps: Math.round(smoothedFps || avg),
      avgFps: Math.round(avg * 10) / 10,
      minFps: Number.isFinite(minFps) ? Math.round(minFps * 10) / 10 : 0,
      maxFps: Math.round(maxFps * 10) / 10,
      warmingUp: elapsed <= WARMUP_SECONDS,
    }
  }

  return {
    start,
    stop,
    sample,
    getProgress,
    isRunning: () => running,
  }
}
