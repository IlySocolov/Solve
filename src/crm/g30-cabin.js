import * as THREE from 'three'

const lerp = THREE.MathUtils.lerp
const roofStart = .25
const roofEnd = .73
const pillarStart = .478
const pillarEnd = .516
const glassEnd = .916

function bezier(a, b, c, d, t) {
  const inverse = 1 - t
  return inverse ** 3 * a + 3 * inverse ** 2 * t * b
    + 3 * inverse * t ** 2 * c + t ** 3 * d
}

export function addG30Cabin({ add, surface, line, sides, materials, deckAt }) {
  const { paint, glass, black, chrome, light } = materials
  const roofEdge = new THREE.CatmullRomCurve3([
    new THREE.Vector3(.578, 1.377, .105),
    new THREE.Vector3(.606, 1.413, -.015),
    new THREE.Vector3(.640, 1.435, -.236),
    new THREE.Vector3(.647, 1.441, -.468),
    new THREE.Vector3(.638, 1.428, -.696),
    new THREE.Vector3(.610, 1.401, -.881),
    new THREE.Vector3(.566, 1.361, -1.029),
  ], false, 'centripetal')

  function roofPoint(q, distance) {
    const { x, y, z } = roofEdge.getPointAt(distance)
    const crown = 1 - q ** 2
    return [
      q * x,
      y + (.026 + .004 * Math.sin(Math.PI * distance)) * crown,
      z + lerp(.067, -.071, distance) * crown,
    ]
  }

  function screenPoint(front, q, t) {
    const [topX, topY, topZ] = roofPoint(q, front ? 0 : 1)
    const footX = q * (front ? .771 : .734)
    const footZ = front ? .735 + .081 * (1 - q ** 2) : -1.565 - .064 * (1 - q ** 2)
    const footY = deckAt(footX, footZ)[1] + .009
    const rise = topY - footY
    const span = topZ - footZ
    return [
      bezier(footX, lerp(footX, topX, .32), lerp(footX, topX, .78), topX, t),
      bezier(footY, footY + rise * .24, topY - rise * .115, topY, t),
      bezier(footZ, footZ + span * .29, topZ - span * .255, topZ, t),
    ]
  }

  surface(32, 24, (u, v) => screenPoint(true, u * 2 - 1, v), glass, 'roof')
  surface(32, 32, (u, v) => roofPoint(u * 2 - 1, v), paint, 'roof')
  surface(32, 24, (u, v) => screenPoint(false, u * 2 - 1, v), glass, 'roof', true)

  const upholstery = black.clone()
  upholstery.color.set('#5b534a')
  const cushion = new THREE.SphereGeometry(1, 22, 14)
  function cabinVolume(material, x, y, z, width, height, depth, lean = 0) {
    const mesh = add(cushion, material, x, y, z)
    mesh.scale.set(width, height, depth)
    mesh.rotation.x = lean
  }
  cabinVolume(black, 0, .988, .494, .693, .062, .233)
  cabinVolume(black, 0, 1.021, .235, .103, .055, .106)
  for (const [x, z] of [[.354, -.266], [-.354, -.266], [.352, -1.102], [-.352, -1.102]]) {
    cabinVolume(upholstery, x, 1.012, z + .154, .206, .063, .239)
    cabinVolume(upholstery, x, 1.095, z, .209, .174, .090, -.23)
    cabinVolume(upholstery, x, 1.256, z - .052, .094, .063, .048, -.23)
  }

  for (const [start, end, height] of [[-.72, -.08, .063], [-.03, .69, .093]]) {
    const wiper = Array.from({ length: 7 }, (_, index) => {
      const t = index / 6
      const [x, y, z] = screenPoint(true, lerp(start, end, t), height + .026 * Math.sin(Math.PI * t))
      return [x, y + .004, z + .007]
    })
    line(wiper, .004, black, false, 'roof')
  }
  surface(16, 16, (u, v) => {
    const [x, y, z] = roofPoint((u * 2 - 1) * .063, lerp(.77, .956, v))
    const fin = Math.sin(Math.PI * v) ** 1.5 * (.25 + .75 * v) * .085
    return [x * (1 - .77 * Math.sin(Math.PI * v)), y + fin * Math.sin(Math.PI * u), z]
  }, paint, 'roof')

  function cabinEdge(u) {
    if (u <= roofStart) return screenPoint(true, 1, u / roofStart)
    if (u >= roofEnd) return screenPoint(false, 1, (1 - u) / (1 - roofEnd))
    return roofPoint(1, (u - roofStart) / (roofEnd - roofStart))
  }

  function sidePoint(sign, u, v) {
    const [topX, topY, topZ] = cabinEdge(u)
    const arch = Math.sin(Math.PI * u)
    const footZ = topZ + .160 * arch ** 1.4
    const footX = lerp(.771, .734, u) + .058 * arch
    const footY = deckAt(footX, footZ)[1] + .008
    const halfDifference = Math.max(0, footX - topX)
    return [
      sign * bezier(footX, footX - halfDifference * .23, topX + halfDifference * .37, topX, v),
      bezier(footY, lerp(footY, topY, .36), lerp(footY, topY, .956), topY, v),
      lerp(footZ, topZ, v),
    ]
  }

  function windowBottom(u) {
    return .106 + .09 * THREE.MathUtils.smoothstep(u, .835, glassEnd)
  }

  function windowTop(u) {
    if (u >= .822) {
      return lerp(.84, windowBottom(glassEnd), THREE.MathUtils.smoothstep(u, .822, glassEnd))
    }
    return .84 + .019 * Math.sin(Math.PI * (u - .172) / .65)
  }

  const sample = (length, getPoint) => Array.from({ length }, (_, index) => getPoint(index / (length - 1)))

  for (const [side, sign] of sides) {
    const frontDoor = `${side}-front-door`
    const rearDoor = `${side}-rear-door`
    const rearFender = `${side}-rear-fender`
    const outerNormal = sign > 0
    const zero = () => 0
    const one = () => 1

    function band(from, to, lower, upper, material, part) {
      surface(24, 10, (u, v) => {
        const t = lerp(from, to, u)
        return sidePoint(sign, t, lerp(lower(t), upper(t), v))
      }, material, part, outerNormal)
    }

    band(0, pillarStart, zero, windowBottom, paint, frontDoor)
    band(pillarStart, glassEnd, zero, windowBottom, paint, rearDoor)
    band(0, pillarStart, windowBottom, windowTop, glass, frontDoor)
    band(pillarStart, pillarEnd, windowBottom, windowTop, black, 'roof')
    band(pillarEnd, glassEnd, windowBottom, windowTop, glass, rearDoor)
    band(0, .74, windowTop, one, paint, 'roof')
    band(.74, glassEnd, windowTop, one, paint, rearFender)
    band(glassEnd, 1, zero, one, paint, rearFender)

    function trim(at, start, end, radius, material, part) {
      line(sample(31, t => {
        const u = lerp(start, end, t)
        const [x, y, z] = sidePoint(sign, u, at(u))
        return [x + sign * .003, y, z]
      }), radius, material, false, part)
    }

    trim(windowTop, .026, glassEnd, .004, chrome, 'roof')
    trim(windowBottom, .026, glassEnd, .004, chrome, 'roof')
    trim(() => .997, .009, .235, .0025, black, 'roof')
    trim(() => .997, .749, .986, .0025, black, rearFender)
    const pillarStrip = (u, part) => line(sample(9, t => {
      const [x, y, z] = sidePoint(sign, u, lerp(windowBottom(u), windowTop(u), t))
      return [x + sign * .002, y, z]
    }), .003, black, false, part)
    pillarStrip(pillarStart, frontDoor)
    pillarStrip(pillarEnd, rearDoor)

    const mirrorZ = .596
    const mirrorY = deckAt(.812, mirrorZ)[1] + .090
    const mirrorX = .956
    const stem = add(new THREE.SphereGeometry(1, 24, 12), black, sign * .861, mirrorY - .037, mirrorZ + .035, frontDoor)
    stem.scale.set(.105, .031, .053)
    stem.rotation.z = sign * .25
    stem.rotation.y = sign * .43

    const rimWidth = .116
    const rimHeight = .053
    function mirrorPoint(angle, distance, depth, width = rimWidth, height = rimHeight, centerShift = 0) {
      const radius = Math.sin(Math.PI * distance / 2)
      const x = width * Math.cos(angle) * radius
      const y = height * Math.sin(angle) * radius
      return [
        sign * (mirrorX + x),
        mirrorY + y + .094 * x,
        mirrorZ - .125 * x + .12 * y + centerShift + depth * Math.cos(Math.PI * distance / 2),
      ]
    }

    surface(26, 12, (u, v) => mirrorPoint(lerp(-.205, Math.PI + .19, u), v, .102),
      paint, frontDoor, !outerNormal)
    surface(26, 12, (u, v) => mirrorPoint(lerp(Math.PI + .19, Math.PI * 2 - .205, u), v, .102),
      black, frontDoor, !outerNormal)
    surface(32, 9, (u, v) => mirrorPoint(u * Math.PI * 2, v, -.012, rimWidth, rimHeight, -.001),
      black, frontDoor, outerNormal)
    surface(32, 9, (u, v) => mirrorPoint(u * Math.PI * 2, v, -.008, rimWidth * .90, rimHeight * .81, -.017),
      chrome, frontDoor, outerNormal)
    line(sample(12, t => {
      const [x, y, z] = mirrorPoint(lerp(-.15, .315, t), lerp(.46, .96, t), .102)
      return [x + sign * .002, y, z + .003]
    }), .0028, light, false, frontDoor)
  }
}
