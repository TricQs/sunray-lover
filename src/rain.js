import * as T from 'three/webgpu'
import {
  positionLocal,
  cameraPosition,
  instanceIndex,
  hash,
  uv,
  vec3,
  float,
  color,
  mix,
  smoothstep,
  uniform,
} from 'three/tsl'
import { clock, daylight, rainAmount } from './config.js'

/**
 * High-performance 100% GPU-animated rainfall volume that follows the camera seamlessly.
 * - Crossed double-quad streaks so raindrops remain crisp from any viewing angle
 * - Wraps continuously around cameraPosition in the vertex shader (zero CPU per-drop loop)
 * - In indoor mode (Japanese House), automatically clips raindrops inside the house footprint
 *   so rain pours visibly outside every window into the koi garden without ever entering rooms!
 * - Zero GPU overhead when rain is OFF (group.visible = false)
 */
export function createRainSystem(scene) {
  const group = new T.Group()
  scene.add(group)

  const indoorFlag = uniform(0.0)
  const COUNT = 2400
  const BOX_XZ = 54.0
  const BOX_Y = 28.0

  // Crossed two-plane streak geometry (4 triangles, 8 verts) so drops catch light from all angles
  const streakGeo = new T.BufferGeometry()
  const w = 0.015
  const h = 0.88
  const verts = new Float32Array([
    -w, -h * 0.5, 0,   w, -h * 0.5, 0,   w, h * 0.5, 0,  -w, h * 0.5, 0,
     0, -h * 0.5, -w,  0, -h * 0.5, w,   0, h * 0.5, w,   0, h * 0.5, -w,
  ])
  const uvs = new Float32Array([
    0, 0,  1, 0,  1, 1,  0, 1,
    0, 0,  1, 0,  1, 1,  0, 1,
  ])
  const idx = [0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]
  streakGeo.setAttribute('position', new T.BufferAttribute(verts, 3))
  streakGeo.setAttribute('uv', new T.BufferAttribute(uvs, 2))
  streakGeo.setIndex(idx)

  const rainMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    side: T.DoubleSide,
    fog: false,
  })

  const id = instanceIndex.toFloat()
  const rx = hash(id.mul(1.13).add(11.7))
  const ry = hash(id.mul(2.41).add(47.3))
  const rz = hash(id.mul(3.79).add(89.1))
  const rSpeed = hash(id.mul(5.17).add(131.9))

  const fallSpeed = float(19.5).add(rSpeed.mul(8.5))
  const windX = float(2.1)
  const windZ = float(1.15)

  // Continuous world-space wrap around cameraPosition using fract()
  const rawX = rx.mul(BOX_XZ).add(clock.mul(windX))
  const rawY = ry.mul(BOX_Y).sub(clock.mul(fallSpeed))
  const rawZ = rz.mul(BOX_XZ).add(clock.mul(windZ))

  const relX = rawX.sub(cameraPosition.x).div(BOX_XZ).fract().sub(0.5).mul(BOX_XZ)
  const relY = rawY.sub(cameraPosition.y).div(BOX_Y).fract().sub(0.5).mul(BOX_Y)
  const relZ = rawZ.sub(cameraPosition.z).div(BOX_XZ).fract().sub(0.5).mul(BOX_XZ)

  const dropCenter = vec3(
    cameraPosition.x.add(relX),
    cameraPosition.y.add(relY),
    cameraPosition.z.add(relZ),
  )

  // Slight aerodynamic slant matching the wind vector
  const local = positionLocal
  const slanted = vec3(
    local.x.add(local.y.mul(-0.11)),
    local.y.mul(float(0.75).add(rSpeed.mul(0.55))),
    local.z.add(local.y.mul(-0.06)),
  )

  rainMat.positionNode = dropCenter.add(slanted)

  // Distance fade (soft near-camera cutout & gentle far distance fade)
  const distCam = vec3(relX, relY, relZ).length()
  const nearFade = smoothstep(0.95, 3.0, distCam)
  const farFade = smoothstep(BOX_XZ * 0.52, BOX_XZ * 0.24, distCam)

  // Exclude interior House envelope (|x| < 11.4, |z| < 8.4, y < 12.6) when indoor profile is active
  const inHouseX = smoothstep(11.8, 11.2, dropCenter.x.abs())
  const inHouseZ = smoothstep(8.8, 8.2, dropCenter.z.abs())
  const inHouseY = smoothstep(12.8, 12.2, dropCenter.y)
  const insideHouse = inHouseX.mul(inHouseZ).mul(inHouseY).mul(indoorFlag)
  const outsideMask = insideHouse.oneMinus()

  // Tapered vertical streak alpha (bright core, soft tips)
  const uvN = uv()
  const tipFade = smoothstep(0.0, 0.28, uvN.y).mul(smoothstep(1.0, 0.58, uvN.y))
  const edgeFade = smoothstep(0.0, 0.35, uvN.x).mul(smoothstep(1.0, 0.65, uvN.x))

  const rainCol = mix(color(0x88b0d8), color(0xd8ecff), daylight)
  rainMat.colorNode = rainCol.mul(float(0.85).add(daylight.mul(0.45)))
  rainMat.opacityNode = tipFade
    .mul(edgeFade)
    .mul(nearFade)
    .mul(farFade)
    .mul(outsideMask)
    .mul(rainAmount)
    .mul(float(0.28).add(rSpeed.mul(0.22)))

  const rainMesh = new T.InstancedMesh(streakGeo, rainMat, COUNT)
  rainMesh.frustumCulled = false
  rainMesh.renderOrder = 22
  const idMat = new T.Matrix4()
  for (let i = 0; i < COUNT; i++) {
    rainMesh.setMatrixAt(i, idMat)
  }
  rainMesh.instanceMatrix.needsUpdate = true
  group.add(rainMesh)

  // Subtle floating rain-mist sheets drifting softly near ground/mid-air when raining
  const MIST_COUNT = 64
  const mistGeo = new T.PlaneGeometry(14, 7.5)
  const mistMat = new T.MeshBasicNodeMaterial({
    transparent: true,
    depthWrite: false,
    side: T.DoubleSide,
    fog: false,
  })
  const mid = instanceIndex.toFloat()
  const mx = hash(mid.mul(4.1).add(19.3))
  const my = hash(mid.mul(7.3).add(61.7))
  const mz = hash(mid.mul(9.7).add(103.1))
  const mRelX = mx.mul(52).add(clock.mul(1.8)).sub(cameraPosition.x).div(52).fract().sub(0.5).mul(52)
  const mRelY = my.mul(14).sub(4).add(clock.mul(-0.4)).div(14).fract().sub(0.5).mul(14)
  const mRelZ = mz.mul(52).add(clock.mul(0.9)).sub(cameraPosition.z).div(52).fract().sub(0.5).mul(52)
  const mCenter = vec3(
    cameraPosition.x.add(mRelX),
    cameraPosition.y.add(mRelY),
    cameraPosition.z.add(mRelZ),
  )
  mistMat.positionNode = mCenter.add(positionLocal)

  const mUV = uv()
  const mRadial = mUV.sub(0.5).length().mul(2.0).clamp(0, 1)
  const mSoft = smoothstep(1.0, 0.12, mRadial)
  const mDist = vec3(mRelX, mRelY, mRelZ).length()
  const mMask = smoothstep(4.0, 11.0, mDist)
    .mul(smoothstep(28.0, 15.0, mDist))
    .mul(indoorFlag.oneMinus()) // keep rain mist strictly outdoor

  mistMat.colorNode = mix(color(0x3a526e), color(0x9fb2c4), daylight)
  mistMat.opacityNode = mSoft.mul(mMask).mul(rainAmount).mul(0.065)

  const mistMesh = new T.InstancedMesh(mistGeo, mistMat, MIST_COUNT)
  mistMesh.frustumCulled = false
  mistMesh.renderOrder = 21
  for (let i = 0; i < MIST_COUNT; i++) {
    mistMesh.setMatrixAt(i, idMat)
  }
  mistMesh.instanceMatrix.needsUpdate = true
  group.add(mistMesh)

  group.visible = false

  function setIndoor(isIndoor) {
    indoorFlag.value = isIndoor ? 1.0 : 0.0
  }

  function update() {
    group.visible = rainAmount.value > 0.008
  }

  return { group, setIndoor, update }
}
