const loader = document.querySelector('#loader')
let finished = false

// Milestones estimate work completed, not network bytes.
export function stage(value, label) {
  loader.querySelector('progress').value = value
  loader.querySelector('span').textContent = value + '%'
  loader.querySelector('.stage').textContent = label
  // Let the browser paint before the next synchronous scene build.
  return new Promise((resolve) =>
    requestAnimationFrame(() => requestAnimationFrame(resolve)),
  )
}

export function fail(error) {
  if (finished) return
  finished = true
  console.error(error)
  loader.querySelector('.stage').textContent =
    'Could not start the scene. Check your connection and graphics settings.'
  loader.querySelector('button').hidden = false
}

export function firstFrame() {
  if (finished) return
  finished = true
  window.removeEventListener('error', fail)
  stage(100, 'Ready').then(() => {
    setTimeout(() => loader.classList.add('done'), 240)
    setTimeout(() => loader.remove(), 850)
  })
}
window.addEventListener('error', fail)
stage(5, 'Loading renderer')
