import {
  GODRAY_MODES,
  rayIntensity,
  rayHaze,
  rayReach,
  cloudGaps,
  auroraEnabled,
  fireworksEnabled,
  rainState,
} from './config.js'
import {
  TIME_PRESETS,
  SPEED_MODES,
  formatClock,
  periodName,
} from './time.js'
import './style.css'

export function createUI({
  worlds,
  initialWorld = worlds[0],
  time,
  cameraCtrl,
  post,
  onSelectWorld,
  onStartBenchmark,
  onStopBenchmark,
}) {
  const isTouch =
    window.matchMedia('(pointer: coarse)').matches ||
    navigator.maxTouchPoints > 0

  // 1) Top-left: Location Switcher (Mountain / Village / City / House) + subtle credits
  const topLeft = document.createElement('div')
  topLeft.className = 'top-left'
  topLeft.innerHTML = `
    <div class="world-pills" role="tablist" aria-label="Locations">
      ${worlds
        .map(
          (w) =>
            `<button class="world-btn" data-world="${w.id}" aria-pressed="${w.id === initialWorld.id}">${w.label}</button>`,
        )
        .join('')}
    </div>
    <a class="credit" href="https://www.youtube.com/@tricq69" target="_blank" rel="noopener noreferrer">By TricQ</a>`
  document.body.append(topLeft)

  // 2) Top-right: Benchmark + Hide UI + Help + FPS readout + Ghost restore button
  const topRight = document.createElement('div')
  topRight.className = 'top-right'
  topRight.innerHTML = `
    <div class="top-actions">
      <button id="benchBtn" title="Run 60s Cinematic Benchmark (B)" aria-label="Run 60s Benchmark">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round">
          <path d="M12 14l4-4"/>
          <path d="M3.34 19a10 10 0 1 1 17.32 0"/>
        </svg>
      </button>
      <button id="hideUiBtn" title="Hide UI (H)" aria-label="Hide UI">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round">
          <path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7S2 12 2 12Z"/>
          <circle cx="12" cy="12" r="2.8"/>
          <path d="M4 4l16 16"/>
        </svg>
      </button>
      <button id="helpBtn" aria-expanded="false" title="Controls" aria-label="Controls">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round">
          <circle cx="12" cy="12" r="9"/>
          <path d="M9.5 9.3a2.6 2.6 0 0 1 4.9 1.1c0 1.6-2.4 2-2.4 3.4"/>
          <circle cx="12" cy="17.2" r="0.7" fill="currentColor"/>
        </svg>
      </button>
    </div>
    <output id="fps">WebGPU…</output>`
  document.body.append(topRight)

  const showUiBtn = document.createElement('button')
  showUiBtn.className = 'show-ui-ghost'
  showUiBtn.hidden = true
  showUiBtn.title = 'Show UI (H)'
  showUiBtn.setAttribute('aria-label', 'Show UI')
  showUiBtn.innerHTML = `
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round">
      <path d="M2 12s3.8-7 10-7 10 7 10 7-3.8 7-10 7S2 12 2 12Z"/>
      <circle cx="12" cy="12" r="3"/>
    </svg>`
  document.body.append(showUiBtn)

  // 3) Bottom Director Dock + Vista Shot Pills + Popovers (Time, Sun Rays, Controls)
  const dock = document.createElement('footer')
  dock.innerHTML = `
    <div id="vistaBar" class="vista-bar" aria-label="Preset camera vistas"></div>

    <aside id="rayPanel" hidden aria-label="Sun Ray Settings">
      <header>
        <strong>Volumetric Sun Rays</strong>
        <span class="sub">3 Modes</span>
      </header>
      <div class="mode-grid">
        ${Object.entries(GODRAY_MODES)
          .map(
            ([key, cfg]) =>
              `<button class="mode-btn" data-raymode="${key}" aria-pressed="${key === 'world'}" title="${cfg.desc}">${cfg.label}</button>`,
          )
          .join('')}
      </div>
      <p id="rayModeDesc" class="mode-desc">${GODRAY_MODES.world.desc}</p>
      <label class="slider-row"><span>Intensity</span><input id="rayInt" type="range" min="0" max="2" step="0.05" value="1.15"><b>115%</b></label>
      <label class="slider-row"><span>Haze / Fog</span><input id="rayHaze" type="range" min="0.2" max="2" step="0.05" value="1"><b>100%</b></label>
      <label class="slider-row"><span>Far Reach</span><input id="rayReach" type="range" min="0.35" max="1.8" step="0.05" value="1"><b>100%</b></label>
      <button id="cloudGapsBtn" class="toggle-row" aria-pressed="true"><span>Sky Cloud Breaks</span><i></i></button>
    </aside>

    <aside id="timePanel" hidden aria-label="Time of Day">
      <header>
        <strong id="periodLabel">Golden Hour</strong>
        <div class="inline-btns">
          <button id="pauseBtn" aria-pressed="false">Pause</button>
        </div>
      </header>
      <input id="timeSlider" type="range" min="0" max="1439" step="1" aria-label="Hour">
      <div class="preset-row">
        ${TIME_PRESETS.map(
          (p) => `<button data-hour="${p.hour}">${p.label}</button>`,
        ).join('')}
      </div>
      <div class="speed-row">
        <span class="sub">Cycle speed</span>
        <div class="inline-btns">
          ${SPEED_MODES.map(
            (s) =>
              `<button data-speed="${s.id}" aria-pressed="${s.id === '1x'}">${s.label}</button>`,
          ).join('')}
        </div>
      </div>
    </aside>

    <aside id="fxPanel" hidden aria-label="Weather & Night Effects">
      <header>
        <strong>Atmosphere &amp; FX</strong>
        <span class="sub">Weather &amp; Night</span>
      </header>
      <button id="rainBtn" class="toggle-row" aria-pressed="${rainState.enabled}">
        <span class="toggle-label"><strong>Rain</strong><small>Dynamic overcast &amp; rainfall</small></span>
        <i></i>
      </button>
      <button id="auroraBtn" class="toggle-row" aria-pressed="${auroraEnabled.value > 0.5}">
        <span class="toggle-label"><strong>Aurora Borealis</strong><small>Mountain · Night sky</small></span>
        <i></i>
      </button>
      <button id="fireworksBtn" class="toggle-row" aria-pressed="${fireworksEnabled.value > 0.5}">
        <span class="toggle-label"><strong>Hanabi Fireworks</strong><small>Village · Night festival</small></span>
        <i></i>
      </button>
    </aside>

    <aside id="helpPanel" hidden aria-label="Controls">
      <header>
        <strong>Controls</strong>
        <a class="help-credit" href="https://www.youtube.com/@tricq69" target="_blank" rel="noopener noreferrer">By TricQ ↗</a>
      </header>
      <div class="help-grid">
        <span><kbd>Drag</kbd> Look / pan camera</span>
        <span><kbd>W A S D</kbd> Walk (Walk mode)</span>
        <span><kbd>Shift / Space</kbd> Sprint / Jump</span>
        <span><kbd>1 – 5</kbd> Switch Vista / Room</span>
        <span><kbd>V</kbd> Vista / Cinematic / Walk</span>
        <span><kbd>G</kbd> Cycle God Ray mode</span>
        <span><kbd>R</kbd> Toggle Rain</span>
        <span><kbd>B</kbd> Run 60s Benchmark</span>
        <span><kbd>P</kbd> Pause / resume time</span>
        <span><kbd>H</kbd> Hide / show UI</span>
      </div>
    </aside>

    <nav aria-label="Director dock">
      <div class="seg" role="group" aria-label="Camera mode">
        <button data-cammode="vista" aria-pressed="true">Vista</button>
        <button data-cammode="cinematic" aria-pressed="false">Cine</button>
        <button data-cammode="walk" aria-pressed="false">Walk</button>
      </div>
      <span class="dock-sep" aria-hidden="true"></span>
      <button id="timeBtn" class="dock-pill" aria-expanded="false" aria-controls="timePanel">
        <span id="sunGlyph" aria-hidden="true">☀</span>
        <b id="clockText">17:13</b>
        <span id="speedBadge" class="badge">1×</span>
      </button>
      <span class="dock-sep" aria-hidden="true"></span>
      <button id="rayBtn" class="dock-pill" aria-expanded="false" aria-controls="rayPanel">
        <span class="ray-icon" aria-hidden="true">✦</span>
        <span class="ray-prefix">Rays</span>
        <b id="rayModeLabel">World-Wide</b>
      </button>
      <span class="dock-sep" aria-hidden="true"></span>
      <button id="fxBtn" class="dock-pill" aria-expanded="false" aria-controls="fxPanel" title="Weather, Aurora &amp; Fireworks">
        <span class="fx-icon" aria-hidden="true">✧</span>
        <b>FX</b>
        <span id="rainDot" class="fx-dot" hidden aria-hidden="true"></span>
      </button>
    </nav>`
  document.body.append(dock)

  // 4) Mobile Walk Touch Controls (visible only in Walk mode on touch screens)
  const touchPad = document.createElement('div')
  touchPad.className = 'touch-pad'
  touchPad.hidden = true
  touchPad.innerHTML = `
    <div id="walkJoy" class="joystick"><div class="joy-ring"><div id="walkKnob" class="joy-knob"></div></div></div>
    <div class="touch-actions">
      <button id="jumpBtn" class="touch-act-btn">Jump</button>
      <button id="sprintBtn" class="touch-act-btn sprint-btn">Sprint</button>
    </div>`
  document.body.append(touchPad)

  // 5) RDR2-Style Live Benchmark HUD & Final Results Pop-up Modal
  const benchHud = document.createElement('div')
  benchHud.className = 'bench-hud'
  benchHud.hidden = true
  benchHud.innerHTML = `
    <div class="bench-hud-top">
      <div class="bench-title"><span class="bench-rec"></span><strong>CINEMATIC BENCHMARK</strong><span id="benchWorldTag" class="bench-tag">Mountain</span></div>
      <div class="bench-metrics">
        <span><small>FPS</small><b id="bmLiveFps">--</b></span>
        <span><small>AVG</small><b id="bmLiveAvg">--</b></span>
        <span><small>MIN</small><b id="bmLiveMin">--</b></span>
        <span><small>MAX</small><b id="bmLiveMax">--</b></span>
      </div>
      <div class="bench-right">
        <span id="bmTimer" class="bench-timer">00:00 / 01:00</span>
        <button id="benchStopBtn" class="bench-stop-btn" title="Cancel Benchmark (Esc)">Stop</button>
      </div>
    </div>
    <div class="bench-progress-track"><div id="bmProgressFill" class="bench-progress-fill"></div></div>`
  document.body.append(benchHud)

  const benchModal = document.createElement('div')
  benchModal.className = 'bench-modal-backdrop'
  benchModal.hidden = true
  benchModal.setAttribute('role', 'dialog')
  benchModal.setAttribute('aria-modal', 'true')
  benchModal.setAttribute('aria-label', 'Benchmark Results')
  benchModal.innerHTML = `
    <div class="bench-modal">
      <header class="bench-modal-head">
        <div>
          <span class="bench-eyebrow">CINEMATIC BENCHMARK COMPLETE</span>
          <h2 id="bmResTitle">Sunray Lover · Results</h2>
        </div>
        <button id="bmCloseX" class="bench-close-x" aria-label="Close">✕</button>
      </header>

      <div class="bench-hero-stat">
        <span class="bench-hero-label">AVERAGE FRAME RATE</span>
        <div class="bench-hero-value"><strong id="bmResAvg">0.0</strong><span>FPS</span></div>
        <span id="bmResMs" class="bench-hero-sub">0.0 ms avg frame time · 0 frames</span>
      </div>

      <div class="bench-stat-grid">
        <div class="bench-stat-card">
          <span>MIN FPS</span>
          <strong id="bmResMin">0.0</strong>
        </div>
        <div class="bench-stat-card">
          <span>MAX FPS</span>
          <strong id="bmResMax">0.0</strong>
        </div>
        <div class="bench-stat-card">
          <span>1% LOW</span>
          <strong id="bmResLow1">0.0</strong>
        </div>
      </div>

      <div id="bmResMeta" class="bench-meta"></div>

      <div class="bench-modal-actions">
        <button id="bmRerunBtn" class="bench-btn-primary">Run Again (60s)</button>
        <button id="bmDoneBtn" class="bench-btn-secondary">Close</button>
      </div>
    </div>`
  document.body.append(benchModal)

  const q = (id) =>
    dock.querySelector('#' + id) ||
    topRight.querySelector('#' + id) ||
    touchPad.querySelector('#' + id) ||
    benchHud.querySelector('#' + id) ||
    benchModal.querySelector('#' + id)

  const popovers = [
    ['rayPanel', 'rayBtn'],
    ['timePanel', 'timeBtn'],
    ['fxPanel', 'fxBtn'],
    ['helpPanel', 'helpBtn'],
  ]
  function closePopovers() {
    for (const [id, btn] of popovers) {
      q(id).hidden = true
      q(btn).setAttribute('aria-expanded', 'false')
    }
  }
  function togglePopover(id, btn) {
    const opening = q(id).hidden
    closePopovers()
    if (opening) {
      q(id).hidden = false
      q(btn).setAttribute('aria-expanded', 'true')
    }
  }

  q('rayBtn').onclick = () => togglePopover('rayPanel', 'rayBtn')
  q('timeBtn').onclick = () => togglePopover('timePanel', 'timeBtn')
  q('fxBtn').onclick = () => togglePopover('fxPanel', 'fxBtn')
  q('helpBtn').onclick = () => togglePopover('helpPanel', 'helpBtn')

  // World selection
  let currentWorld = initialWorld
  function renderVistas(world) {
    const bar = q('vistaBar')
    bar.innerHTML = world.vistas
      .map(
        (v, i) =>
          `<button data-vista="${i}" aria-pressed="${i === cameraCtrl.getVistaIndex()}">${i + 1}. ${v.name}</button>`,
      )
      .join('')
    bar.querySelectorAll('[data-vista]').forEach((b) => {
      b.onclick = () => {
        cameraCtrl.setMode('vista')
        cameraCtrl.setVista(Number(b.dataset.vista))
        syncCameraUi()
      }
    })
  }

  topLeft.querySelectorAll('[data-world]').forEach((btn) => {
    btn.onclick = () => {
      const id = btn.dataset.world
      if (currentWorld && currentWorld.id === id) return
      const w = worlds.find((item) => item.id === id)
      if (!w) return
      currentWorld = onSelectWorld(w) || w
      topLeft
        .querySelectorAll('[data-world]')
        .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.world === id)))
      renderVistas(currentWorld)
      syncCameraUi()
    }
  })

  // Camera modes
  function syncCameraUi() {
    const m = cameraCtrl.getMode()
    dock.querySelectorAll('[data-cammode]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.cammode === m))
    })
    q('vistaBar').hidden = m !== 'vista'
    q('vistaBar').querySelectorAll('[data-vista]').forEach((b) => {
      b.setAttribute(
        'aria-pressed',
        String(Number(b.dataset.vista) === cameraCtrl.getVistaIndex()),
      )
    })
    touchPad.hidden = !(isTouch && m === 'walk')
  }
  dock.querySelectorAll('[data-cammode]').forEach((btn) => {
    btn.onclick = () => {
      cameraCtrl.setMode(btn.dataset.cammode)
      syncCameraUi()
    }
  })

  // God Ray 3-mode & sliders
  function applyRayMode(key) {
    post.setMode(key)
    const cfg = GODRAY_MODES[key]
    q('rayModeLabel').textContent = cfg.label
    q('rayModeDesc').textContent = cfg.desc
    dock.querySelectorAll('[data-raymode]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.raymode === key))
    })
  }
  dock.querySelectorAll('[data-raymode]').forEach((b) => {
    b.onclick = () => applyRayMode(b.dataset.raymode)
  })
  q('rayInt').oninput = (e) => {
    const v = +e.target.value
    rayIntensity.value = v
    e.target.nextElementSibling.textContent = Math.round(v * 100) + '%'
  }
  q('rayHaze').oninput = (e) => {
    const v = +e.target.value
    rayHaze.value = v
    e.target.nextElementSibling.textContent = Math.round(v * 100) + '%'
  }
  q('rayReach').oninput = (e) => {
    const v = +e.target.value
    rayReach.value = v
    e.target.nextElementSibling.textContent = Math.round(v * 100) + '%'
  }
  q('cloudGapsBtn').onclick = (e) => {
    cloudGaps.value = cloudGaps.value > 0.5 ? 0 : 1
    e.currentTarget.setAttribute('aria-pressed', String(cloudGaps.value > 0.5))
  }

  // Atmosphere & Night FX toggles (Rain, Mountain Aurora, Village Hanabi Fireworks)
  function syncFxUi() {
    q('rainBtn').setAttribute('aria-pressed', String(rainState.enabled))
    q('auroraBtn').setAttribute('aria-pressed', String(auroraEnabled.value > 0.5))
    q('fireworksBtn').setAttribute('aria-pressed', String(fireworksEnabled.value > 0.5))
    q('rainDot').hidden = !rainState.enabled
  }
  q('rainBtn').onclick = () => {
    rainState.enabled = !rainState.enabled
    syncFxUi()
  }
  q('auroraBtn').onclick = () => {
    auroraEnabled.value = auroraEnabled.value > 0.5 ? 0 : 1
    syncFxUi()
  }
  q('fireworksBtn').onclick = () => {
    fireworksEnabled.value = fireworksEnabled.value > 0.5 ? 0 : 1
    syncFxUi()
  }

  // Time controls
  let lastClockStr = ''
  function syncTimeUi() {
    q('pauseBtn').textContent = time.paused ? 'Resume' : 'Pause'
    q('pauseBtn').setAttribute('aria-pressed', String(time.paused))
    const speedSpec = SPEED_MODES.find((s) => s.id === time.speedId) || SPEED_MODES[0]
    q('speedBadge').textContent = time.paused ? 'Paused' : speedSpec.label
    dock.querySelectorAll('[data-speed]').forEach((b) => {
      b.setAttribute('aria-pressed', String(b.dataset.speed === time.speedId))
    })
  }
  function paintClock() {
    const h = time.hour
    const str = formatClock(h, time.speedId === 'real')
    if (str === lastClockStr) return
    lastClockStr = str
    q('clockText').textContent = str
    q('periodLabel').textContent = periodName(h)
    q('sunGlyph').textContent = h < 5.5 || h >= 19.1 ? '☾' : '☀'
    q('timeSlider').value = Math.floor(h * 60 + 1e-4) % 1440
  }

  q('pauseBtn').onclick = () => {
    time.paused = !time.paused
    syncTimeUi()
  }
  q('timeSlider').oninput = (e) => {
    time.seek(+e.target.value / 60)
    lastClockStr = ''
    syncTimeUi()
    paintClock()
  }
  dock.querySelectorAll('[data-hour]').forEach((b) => {
    b.onclick = () => {
      time.seek(Number(b.dataset.hour))
      lastClockStr = ''
      syncTimeUi()
      paintClock()
    }
  })
  dock.querySelectorAll('[data-speed]').forEach((b) => {
    b.onclick = () => {
      time.setSpeed(b.dataset.speed)
      lastClockStr = ''
      syncTimeUi()
      paintClock()
    }
  })

  // Hide UI toggle (controls & camera stay fully functional!)
  let uiHidden = false
  function setUiHidden(hide) {
    uiHidden = Boolean(hide)
    closePopovers()
    topLeft.hidden = uiHidden
    topRight.hidden = uiHidden
    dock.hidden = uiHidden
    showUiBtn.hidden = !uiHidden
    touchPad.classList.toggle('ghost', uiHidden)
  }
  q('hideUiBtn').onclick = () => setUiHidden(true)
  showUiBtn.onclick = () => setUiHidden(false)

  // RDR2-style Benchmark UI state management
  let benchmarkActive = false
  function fmtSec(sec) {
    const s = Math.max(0, Math.floor(sec))
    const mm = String(Math.floor(s / 60)).padStart(2, '0')
    const ss = String(s % 60).padStart(2, '0')
    return `${mm}:${ss}`
  }

  function setBenchmarkRunning(active, worldLabel = '') {
    benchmarkActive = Boolean(active)
    closePopovers()
    if (benchmarkActive) {
      benchModal.hidden = true
      topLeft.hidden = true
      topRight.hidden = true
      dock.hidden = true
      showUiBtn.hidden = true
      touchPad.hidden = true
      benchHud.hidden = false
      q('benchWorldTag').textContent = worldLabel || currentWorld?.label || ''
      q('bmProgressFill').style.width = '0%'
    } else {
      benchHud.hidden = true
      topLeft.hidden = uiHidden
      topRight.hidden = uiHidden
      dock.hidden = uiHidden
      showUiBtn.hidden = !uiHidden
      syncCameraUi()
    }
  }

  function updateBenchmarkHud(prog) {
    if (!benchmarkActive || !prog) return
    q('bmTimer').textContent = `${fmtSec(prog.elapsed)} / ${fmtSec(prog.duration)}`
    q('bmProgressFill').style.width = `${(prog.ratio * 100).toFixed(1)}%`
    if (prog.warmingUp) {
      q('bmLiveFps').textContent = '…'
      q('bmLiveAvg').textContent = '…'
      q('bmLiveMin').textContent = '…'
      q('bmLiveMax').textContent = '…'
    } else {
      q('bmLiveFps').textContent = String(prog.fps)
      q('bmLiveAvg').textContent = prog.avgFps.toFixed(1)
      q('bmLiveMin').textContent = prog.minFps.toFixed(1)
      q('bmLiveMax').textContent = prog.maxFps.toFixed(1)
    }
  }

  function showBenchmarkResult(res) {
    setBenchmarkRunning(false)
    q('bmResAvg').textContent = res.avgFps.toFixed(1)
    q('bmResMin').textContent = res.minFps.toFixed(1)
    q('bmResMax').textContent = res.maxFps.toFixed(1)
    q('bmResLow1').textContent = res.low1Fps.toFixed(1)
    q('bmResMs').textContent = `${res.avgMs.toFixed(1)} ms avg frame time · ${res.frames.toLocaleString()} frames (${res.duration.toFixed(0)}s)`
    const m = res.meta || {}
    q('bmResTitle').textContent = `${m.world || currentWorld?.label || 'World'} · ${m.backend || 'WebGPU'}`
    const chips = [
      m.resolution,
      m.timeLabel,
      m.rayMode ? `Rays: ${m.rayMode}` : null,
      m.fxSummary,
    ].filter(Boolean)
    q('bmResMeta').innerHTML = chips.map((c) => `<span>${c}</span>`).join('')
    benchModal.hidden = false
  }

  q('benchBtn').onclick = () => onStartBenchmark?.()
  q('benchStopBtn').onclick = () => onStopBenchmark?.()
  const closeBenchModal = () => {
    benchModal.hidden = true
  }
  q('bmCloseX').onclick = closeBenchModal
  q('bmDoneBtn').onclick = closeBenchModal
  benchModal.addEventListener('pointerdown', (e) => {
    if (e.target === benchModal) closeBenchModal()
  })
  q('bmRerunBtn').onclick = () => {
    closeBenchModal()
    onStartBenchmark?.()
  }

  // Touch joystick + Jump & Sprint for Walk mode
  const joyEl = q('walkJoy')
  const knobEl = q('walkKnob')
  const sprintBtn = q('sprintBtn')
  const jumpBtn = q('jumpBtn')
  let joyId = null
  let joyOrigin = { x: 0, y: 0 }
  const JOY_R = 38
  joyEl.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    joyId = e.pointerId
    const rect = joyEl.getBoundingClientRect()
    joyOrigin = { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 }
    joyEl.setPointerCapture(e.pointerId)
  })
  joyEl.addEventListener('pointermove', (e) => {
    if (e.pointerId !== joyId) return
    e.preventDefault()
    e.stopPropagation()
    const dx = e.clientX - joyOrigin.x
    const dy = e.clientY - joyOrigin.y
    const d = Math.min(JOY_R, Math.hypot(dx, dy))
    const a = Math.atan2(dy, dx)
    knobEl.style.transform = `translate3d(${(Math.cos(a) * d).toFixed(1)}px,${(Math.sin(a) * d).toFixed(1)}px,0)`
    const mag = d / JOY_R
    cameraCtrl.setTouchMove({
      x: Math.cos(a) * mag,
      y: -Math.sin(a) * mag,
    })
  })
  const stopJoy = (e) => {
    if (e.pointerId !== joyId) return
    joyId = null
    knobEl.style.transform = 'translate3d(0,0,0)'
    cameraCtrl.setTouchMove({ x: 0, y: 0 })
  }
  joyEl.addEventListener('pointerup', stopJoy)
  joyEl.addEventListener('pointercancel', stopJoy)
  jumpBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    jumpBtn.classList.add('active')
    cameraCtrl.setTouchMove({ jump: true })
  })
  const stopJump = () => {
    jumpBtn.classList.remove('active')
    cameraCtrl.setTouchMove({ jump: false })
  }
  jumpBtn.addEventListener('pointerup', stopJump)
  jumpBtn.addEventListener('pointercancel', stopJump)
  sprintBtn.addEventListener('pointerdown', (e) => {
    e.preventDefault()
    e.stopPropagation()
    sprintBtn.classList.add('active')
    cameraCtrl.setTouchMove({ sprint: true })
  })
  const stopSprint = () => {
    sprintBtn.classList.remove('active')
    cameraCtrl.setTouchMove({ sprint: false })
  }
  sprintBtn.addEventListener('pointerup', stopSprint)
  sprintBtn.addEventListener('pointercancel', stopSprint)

  document.addEventListener('pointerdown', (e) => {
    if (!dock.contains(e.target) && !topRight.contains(e.target)) closePopovers()
  })

  // Keyboard shortcuts
  const rayKeys = Object.keys(GODRAY_MODES)
  document.addEventListener('keydown', (e) => {
    if (e.repeat || e.altKey || e.ctrlKey || e.metaKey) return
    if (e.code === 'Escape') {
      if (benchmarkActive) {
        onStopBenchmark?.()
        return
      }
      if (!benchModal.hidden) {
        closeBenchModal()
        return
      }
      closePopovers()
    }
    if (benchmarkActive) return
    if (e.code === 'KeyB') {
      onStartBenchmark?.()
      return
    }
    if (e.code === 'KeyH') setUiHidden(!uiHidden)
    if (e.code === 'KeyP') q('pauseBtn').click()
    if (e.code === 'KeyR') q('rainBtn').click()
    if (e.code === 'KeyG') {
      const next = rayKeys[(rayKeys.indexOf(post.getMode()) + 1) % rayKeys.length]
      applyRayMode(next)
    }
    if (e.code === 'KeyV') {
      const modes = ['vista', 'cinematic', 'walk']
      cameraCtrl.setMode(modes[(modes.indexOf(cameraCtrl.getMode()) + 1) % modes.length])
      syncCameraUi()
    }
    if (/^Digit[1-9]$/.test(e.code)) {
      const idx = Number(e.code[5]) - 1
      if (idx < currentWorld.vistas.length) {
        cameraCtrl.setMode('vista')
        cameraCtrl.setVista(idx)
        syncCameraUi()
      }
    }
  })

  renderVistas(currentWorld)
  syncCameraUi()
  syncTimeUi()
  syncFxUi()
  paintClock()

  function setActiveWorldUi(id) {
    const w = worlds.find((item) => item.id === id)
    if (w && w.instance) currentWorld = w.instance
    topLeft
      .querySelectorAll('[data-world]')
      .forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.world === id)))
    if (currentWorld) renderVistas(currentWorld)
    syncCameraUi()
  }

  function setBenchmarkStage(label) {
    q('benchWorldTag').textContent = label
  }

  return {
    paintClock,
    syncCameraUi,
    setActiveWorldUi,
    setBenchmarkRunning,
    setBenchmarkStage,
    updateBenchmarkHud,
    showBenchmarkResult,
    setFps(text) {
      q('fps').textContent = text
    },
  }
}
