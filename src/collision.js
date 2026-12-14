// Fast 2.5D sliding capsule collision solver for Walk mode & camera anti-clipping.
// Supports both AABB ('box') and vertical cylinder ('circle') obstacles filtered by floor Y range.

export function boxCollider(cx, cz, w, d, y0 = -20, y1 = 80) {
  return {
    type: 'box',
    minX: cx - w * 0.5,
    maxX: cx + w * 0.5,
    minZ: cz - d * 0.5,
    maxZ: cz + d * 0.5,
    y0,
    y1,
  }
}

export function circleCollider(x, z, r, y0 = -20, y1 = 80) {
  return { type: 'circle', x, z, r, y0, y1 }
}

/**
 * Push `pos` (camera eye position) cleanly outside any colliding AABB or circle obstacle
 * whose vertical interval overlaps the player's body `[footY + 0.18, footY + bodyHeight]`.
 * Uses 3 relaxation iterations so corner intersections (e.g. wall + cabinet) resolve without jitter.
 */
export function resolveCollisions(
  pos,
  colliders,
  { radius = 0.36, eyeHeight = 1.62, stepClearance = 0.18 } = {},
) {
  if (!colliders || !colliders.length) return false
  const footY = pos.y - eyeHeight
  const headY = pos.y + 0.14
  let hit = false

  for (let iter = 0; iter < 3; iter++) {
    let moved = false
    for (let i = 0; i < colliders.length; i++) {
      const c = colliders[i]
      if (c.y1 <= footY + stepClearance || c.y0 >= headY) continue

      if (c.type === 'circle') {
        const dx = pos.x - c.x
        const dz = pos.z - c.z
        const minDist = c.r + radius
        const d2 = dx * dx + dz * dz
        if (d2 < minDist * minDist) {
          const d = Math.sqrt(d2)
          if (d > 1e-5) {
            const push = minDist - d
            pos.x += (dx / d) * push
            pos.z += (dz / d) * push
          } else {
            pos.x += minDist
          }
          hit = moved = true
        }
      } else {
        // Circle-vs-AABB closest point push-out
        const closestX = Math.max(c.minX, Math.min(pos.x, c.maxX))
        const closestZ = Math.max(c.minZ, Math.min(pos.z, c.maxZ))
        const dx = pos.x - closestX
        const dz = pos.z - closestZ
        const d2 = dx * dx + dz * dz
        if (d2 < radius * radius) {
          if (d2 > 1e-8) {
            const d = Math.sqrt(d2)
            const push = radius - d
            pos.x += (dx / d) * push
            pos.z += (dz / d) * push
          } else {
            // Center is strictly inside AABB: push out along shallowest edge
            const penL = pos.x - c.minX
            const penR = c.maxX - pos.x
            const penT = pos.z - c.minZ
            const penB = c.maxZ - pos.z
            const m = Math.min(penL, penR, penT, penB)
            if (m === penL) pos.x = c.minX - radius
            else if (m === penR) pos.x = c.maxX + radius
            else if (m === penT) pos.z = c.minZ - radius
            else pos.z = c.maxZ + radius
          }
          hit = moved = true
        }
      }
    }
    if (!moved) break
  }
  return hit
}

/**
 * Verify a 3D point does not sit inside any solid collider (used by camera guards & unit tests).
 */
export function isPointInsideCollider(x, y, z, colliders, margin = 0.25) {
  if (!colliders || !colliders.length) return false
  for (let i = 0; i < colliders.length; i++) {
    const c = colliders[i]
    if (y < c.y0 - margin || y > c.y1 + margin) continue
    if (c.type === 'circle') {
      const dx = x - c.x
      const dz = z - c.z
      if (dx * dx + dz * dz < (c.r + margin) * (c.r + margin)) return true
    } else if (
      x > c.minX - margin &&
      x < c.maxX + margin &&
      z > c.minZ - margin &&
      z < c.maxZ + margin
    ) {
      return true
    }
  }
  return false
}
