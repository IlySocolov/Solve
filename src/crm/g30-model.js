import * as THREE from 'three'
import { addG30Cabin } from './g30-cabin.js'
import { addG30Lights } from './g30-lights.js'
import { addG30Wheels } from './g30-wheels.js'

const accent = new THREE.Color('#c6fb38')
const carbonQuartz = new THREE.Color('#44464a')
const front = 2.22
const rear = -2.24
const frontLip = .193
const rearLip = .225
const axles = [
  { z: 1.603, track: 1.599, radius: .345 },
  { z: -1.372, track: 1.624, radius: .345 },
]

// The car faces +Z and up is +Y. Left and right belong to the occupants.
const sides = [['left', 1], ['right', -1]]

// Z, shoulder half-width, deck height, and horizontal and vertical shoulder radii.
const sections = [
  [rear, .878, .946, .135, .053], [-2.02, .908, .954, .123, .069], [-1.65, .925, .955, .112, .085],
  [-1.23, .927, .954, .104, .090], [-.80, .912, .948, .106, .082], [-.28, .903, .937, .102, .072],
  [.28, .904, .934, .111, .069], [.74, .911, .945, .114, .076], [1.16, .925, .942, .125, .079],
  [1.58, .928, .916, .130, .065], [1.97, .907, .877, .139, .058], [front, .864, .844, .137, .051],
]

const lerp = THREE.MathUtils.lerp

function sectionAt(z) {
  const last = sections.at(-1)
  if (z >= last[0]) return last.slice(1)
  if (z <= sections[0][0]) return sections[0].slice(1)
  const index = sections.findIndex(([position]) => position >= z)
  const a = sections[index - 1]
  const b = sections[index]
  const previous = sections[Math.max(0, index - 2)]
  const next = sections[Math.min(sections.length - 1, index + 1)]
  const span = b[0] - a[0]
  const t = (z - a[0]) / span
  return [1, 2, 3, 4].map((i) => {
    const startSlope = (b[i] - previous[i]) / (b[0] - previous[0])
    const endSlope = (next[i] - a[i]) / (next[0] - a[0])
    return lerp(a[i], b[i], t * t * (3 - 2 * t))
      + span * t * (1 - t) * ((1 - t) * startSlope - t * endSlope)
  })
}

function lowerEdge(z) {
  const floor = .208 + (rearLip - .208) * THREE.MathUtils.smoothstep(-z, 1.79, -rear)
    + (frontLip - .208) * THREE.MathUtils.smoothstep(z, 2.02, front)
  const radius = .396
  const axle = axles.find(({ z: center }) => Math.abs(center - z) < radius)
  if (!axle) return floor
  const offset = Math.abs(z - axle.z) / radius
  const arc = .333 + .385 * Math.sqrt(1 - offset ** 2)
  return lerp(arc, floor, THREE.MathUtils.smoothstep(offset, .966, 1))
}

function sideWidth(width, t, z) {
  const pinch = Math.sin(Math.PI * t) ** 2
  const flank = Math.sin(Math.PI * (z - rear) / (front - rear)) ** 2
  const crease = .026 * Math.exp(-((t - .85) ** 2) / .004) * (1 - t) ** 2 * 5
  const lowerContour = .045 * flank * Math.exp(-((t - .31) ** 2) / .03) * (1 - t) ** 2
  return width - .104 * (1 - t) ** 2 + .020 * pinch + crease - lowerContour
}

function sidePoint(sign, z, y, section = sectionAt(z)) {
  const [width, top, , radiusY] = section
  const t = THREE.MathUtils.clamp((y - .19) / (top - radiusY - .19), 0, 1)
  return [sign * sideWidth(width, t, z), y, z]
}

function deckParameter(x, [width, , radiusX]) {
  const flatWidth = width - radiusX
  const across = Math.abs(x)
  if (across <= flatWidth) return x / flatWidth
  return Math.sign(x) * (1 + Math.asin(Math.min(1, (across - flatWidth) / radiusX)) * 2 / Math.PI)
}

function deckPoint(parameter, z, section = sectionAt(z)) {
  const [width, top, radiusX, radiusY] = section
  const flatWidth = width - radiusX
  const across = Math.abs(parameter)
  if (across > 1) {
    const angle = (across - 1) * Math.PI / 2
    return [Math.sign(parameter) * (flatWidth + radiusX * Math.sin(angle)), top - radiusY * (1 - Math.cos(angle)), z]
  }
  const crown = (1 - across ** 2) ** 2
  const hoodBend = THREE.MathUtils.smoothstep(z, .69, 1.12) * (1 - .7 * THREE.MathUtils.smoothstep(z, 2.04, front))
  const ridge = lerp(.71, .43, THREE.MathUtils.smoothstep(z, .77, front))
  const pressLine = .035 * hoodBend * Math.exp(-((across - ridge) ** 2) / .027) * crown
  return [parameter * flatWidth, top + .031 * crown + pressLine, z]
}

function deckAt(x, z) {
  const section = sectionAt(z)
  return deckPoint(deckParameter(x, section), z, section)
}

function endZ(x, y, forward) {
  const end = forward ? front : rear
  const section = sectionAt(end)
  const lip = forward ? frontLip : rearLip
  const [width] = sidePoint(1, end, y, section)
  const ratio = Math.min(1, Math.abs(x) / width)
  const extension = forward ? .252 : .232
  const curvature = Math.sqrt(1 - ratio ** 2.4)
  const lowerRound = .83 + .17 * THREE.MathUtils.smoothstep(y, lip, .57)
  return end + (forward ? 1 : -1) * extension * curvature * lowerRound
}

export function createG30() {
  const car = new THREE.Group()
  const panels = new Map()
  const metal = (color, properties = {}) => new THREE.MeshStandardMaterial({
    color, side: THREE.DoubleSide, ...properties,
  })
  const materials = {
    paint: new THREE.MeshPhysicalMaterial({
      color: carbonQuartz, metalness: .65, roughness: .27,
      clearcoat: .86, clearcoatRoughness: .20, side: THREE.DoubleSide,
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: '#17242d', roughness: .28, metalness: .095, clearcoat: .45, clearcoatRoughness: .25,
      transparent: true, opacity: .82, forceSinglePass: true, side: THREE.DoubleSide,
    }),
    chrome: metal('#b7c5cc', { metalness: .74, roughness: .26 }),
    black: metal('#151b20', { roughness: .58 }),
    grille: metal('#11171c', { roughness: .75 }),
    lens: metal('#303f4b', { metalness: .46, roughness: .22 }),
    light: metal('#e4f7ff', { emissive: '#ade1ff', emissiveIntensity: .85 }),
    redLens: metal('#661523', { metalness: .2, roughness: .27 }),
    redLight: metal('#e53737', { emissive: '#a51420', emissiveIntensity: .65 }),
  }
  const { paint, black, chrome } = materials

  function add(geometry, material, x, y, z, partId) {
    if (partId && material === paint && !panels.has(partId)) panels.set(partId, paint.clone())
    const mesh = new THREE.Mesh(geometry, material === paint && partId ? panels.get(partId) : material)
    mesh.position.set(x, y, z)
    mesh.userData.partId = partId
    car.add(mesh)
    return mesh
  }

  function geometry(vertices, indices, normals) {
    const result = new THREE.BufferGeometry()
    result.setAttribute('position', new THREE.Float32BufferAttribute(vertices.flat(), 3))
    result.setIndex(indices)
    if (normals) result.setAttribute('normal', new THREE.Float32BufferAttribute(normals.flat(), 3))
    else result.computeVertexNormals()
    return result
  }

  function surface(columns, rows, point, material, partId, flip = false, normalAt) {
    const vertices = []
    const indices = []
    const normals = normalAt ? [] : null
    for (let row = 0; row <= rows; row += 1) {
      for (let col = 0; col <= columns; col += 1) {
        const vertex = point(col / columns, row / rows)
        vertices.push(vertex)
        if (normals) normals.push(normalAt(vertex))
        if (row === rows || col === columns) continue
        const a = row * (columns + 1) + col
        const b = a + columns + 1
        indices.push(...(flip ? [a, b, a + 1, a + 1, b, b + 1] : [a, a + 1, b, a + 1, b + 1, b]))
      }
    }
    return add(geometry(vertices, indices, normals), material, 0, 0, 0, partId)
  }

  function polygon(vertices, material, partId) {
    const points = vertices.map((point) => new THREE.Vector3(...point))
    const normal = new THREE.Vector3()
    for (let index = 0; index < points.length; index += 1) {
      normal.add(points[index].clone().cross(points[(index + 1) % points.length]))
    }
    normal.normalize()
    const horizontal = points[1].clone().sub(points[0]).normalize()
    const vertical = normal.cross(horizontal)
    const outline = points.map((point) => new THREE.Vector2(point.dot(horizontal), point.dot(vertical)))
    const indices = THREE.ShapeUtils.triangulateShape(outline, []).flat()
    return add(geometry(vertices, indices), material, 0, 0, 0, partId)
  }

  function line(points, radius, material, closed = false, partId) {
    const path = new THREE.CatmullRomCurve3(points.map((point) => new THREE.Vector3(...point)), closed, 'centripetal')
    return add(new THREE.TubeGeometry(path, Math.max(8, points.length * 5), radius, 6, closed),
      material, 0, 0, 0, partId)
  }

  function tangent(a, b) {
    return new THREE.Vector3(...b).sub(new THREE.Vector3(...a))
  }

  function deckNormal([x, , z]) {
    const section = sectionAt(z)
    const param = deckParameter(x, section)
    const across = tangent(deckPoint(Math.max(-2, param - .001), z, section),
      deckPoint(Math.min(2, param + .001), z, section))
    const along = tangent(deckPoint(param, z - .002), deckPoint(param, z + .002))
    return along.cross(across).normalize().toArray()
  }

  function deck(z0, z1, bounds, partId) {
    surface(29, 29, (u, v) => {
      const z = lerp(z0, z1, v)
      const [lo, hi] = bounds(z)
      const section = sectionAt(z)
      return deckPoint(lerp(deckParameter(lo, section), deckParameter(hi, section), u), z, section)
    }, paint, partId, true, deckNormal)
  }

  function deckEnds(forward) {
    const z = forward ? front : rear
    const partId = forward ? 'hood' : 'trunk'
    const section = sectionAt(z)
    const [width, top, , radiusY] = section
    const shoulder = top - radiusY
    const lip = forward ? frontLip : rearLip
    const edgeY = (ratio) => shoulder + (forward ? .034 : .041) * (1 - ratio ** 2)
    const angleRatio = (u, start, end) => Math.sin(lerp(Math.asin(start), Math.asin(end), u))
    const faceBand = (start, end, lower, upper, part) => {
      surface(40, 18, (u, v) => {
        const ratio = angleRatio(u, start, end)
        const y = lerp(lower, typeof upper === 'function' ? upper(ratio) : upper, v)
        const x = ratio * sidePoint(1, z, y, section)[0]
        return [x, y, endZ(x, y, forward)]
      }, paint, part, !forward)
    }
    if (forward) faceBand(-1, 1, lip, edgeY, 'front-bumper')
    else {
      faceBand(-1, 1, lip, .552, 'rear-bumper')
      faceBand(-1, -.72, .552, .743, 'rear-bumper')
      faceBand(.72, 1, .552, .743, 'rear-bumper')
      faceBand(-1, -.72, .743, edgeY, 'right-rear-fender')
      faceBand(.72, 1, .743, edgeY, 'left-rear-fender')
      faceBand(-.72, .72, .557, edgeY, 'trunk')
    }
    surface(48, 16, (u, v) => {
      const ratio = angleRatio(u, -1, 1)
      const x = width * ratio
      const [, upper] = deckPoint(deckParameter(x, section), z, section)
      const edge = edgeY(ratio)
      const angle = v * Math.PI / 2
      return [x, lerp(edge, upper, Math.cos(angle)), lerp(z, endZ(x, edge, forward), Math.sin(angle))]
    }, paint, partId, forward)
  }

  const hoodHalf = (z) => lerp(.74, .55, THREE.MathUtils.smoothstep(z, .75, front))
  const trunkHalf = (z) => lerp(.627, .702, THREE.MathUtils.smoothstep(z, rear, -1.55))
  deck(.755, front, (z) => [-hoodHalf(z), hoodHalf(z)], 'hood')
  deck(rear, -1.549, (z) => [-trunkHalf(z), trunkHalf(z)], 'trunk')
  deck(-1.549, .755, () => [-.724, .724])
  deckEnds(true)
  deckEnds(false)

  function sidePanel(sign, from, to, partId, bottom = lowerEdge, top) {
    const sideNormal = ([, y, z]) => {
      const up = tangent(sidePoint(sign, z, y - .002), sidePoint(sign, z, y + .002))
      const along = tangent(sidePoint(sign, z - .002, y), sidePoint(sign, z + .002, y))
      return up.cross(along).multiplyScalar(sign).normalize().toArray()
    }
    surface(56, 23, (u, v) => {
      const z = lerp(lerp(from[0], from[1], v), lerp(to[0], to[1], v), u)
      const section = sectionAt(z)
      const [, deckHeight, , radiusY] = section
      const low = bottom(z)
      return sidePoint(sign, z, lerp(low, Math.max(low + .001, top ?? deckHeight - radiusY), v), section)
    }, paint, partId, sign > 0, sideNormal)
  }

  for (const [side, sign] of sides) {
    function shoulder(z0, z1, inside, part) {
      deck(z0, z1, (z) => sign > 0 ? [inside(z), sectionAt(z)[0]] : [-sectionAt(z)[0], -inside(z)], `${side}-${part}`)
    }
    shoulder(.755, front, (z) => hoodHalf(z) + .004, 'front-fender')
    shoulder(rear, -1.549, (z) => trunkHalf(z) + .004, 'rear-fender')
    shoulder(-1.549, -1.164, () => .724, 'rear-fender')
    shoulder(-1.160, -.331, () => .724, 'rear-door')
    shoulder(-.327, .751, () => .724, 'front-door')
    shoulder(.751, .755, () => .724, 'front-fender')

    const doorBottom = (z) => Math.max(.294, lowerEdge(z))
    sidePanel(sign, [rear, rear], [-1.865, -2.236], 'rear-bumper')
    sidePanel(sign, [-1.860, -2.233], [-.860, -1.164], `${side}-rear-fender`)
    sidePanel(sign, [-.856, -1.160], [-.292, -.331], `${side}-rear-door`, doorBottom)
    sidePanel(sign, [-.288, -.327], [1.006, .751], `${side}-front-door`, doorBottom)
    sidePanel(sign, [1.010, .755], [2.010, 2.164], `${side}-front-fender`)
    sidePanel(sign, [2.015, 2.168], [front, front], 'front-bumper')
    sidePanel(sign, [-.855, -.862], [1.005, .969], `${side}-sill`, lowerEdge, .291)

    const fender = `${side}-front-fender`
    const rearFender = `${side}-rear-fender`
    const frontDoor = `${side}-front-door`
    const rearDoor = `${side}-rear-door`
    const onSkin = (z, y, offset = .009) => {
      const [x] = sidePoint(sign, z, y)
      return [x + sign * offset, y, z]
    }
    const breather = [[1.047, .375], [1.093, .386], [1.128, .428], [1.151, .518], [1.111, .524], [1.086, .455]]
    polygon(breather.map(([z, y]) => onSkin(z, y, .007)), black, fender)
    line([[1.043, .381], [1.089, .401], [1.12, .459], [1.134, .521]].map(([z, y]) => onSkin(z, y, .012)),
      .004, chrome, false, fender)
    const tailSide = [[rear, .843], [-2.187, .835], [-2.087, .841], [-1.980, .852], [-1.929, .865],
      [-1.994, .877], [-2.112, .882], [-2.203, .893], [rear, .894]]
    polygon(tailSide.map(([z, y]) => onSkin(z, y, .006)), materials.redLens, rearFender)
    const wrap = [[.822, .852], [.854, .863], [.868, .870]].map(([x, y]) => [
      sign * x, y, endZ(x, y, false) - .012,
    ])
    const sideTrace = [[rear, .868], [-2.165, .866], [-2.049, .862], [-1.957, .864]]
      .map(([z, y]) => onSkin(z, y, .010))
    line([...wrap, ...sideTrace], .005, materials.redLight, false, rearFender)

    for (const [z, part] of [[-.152, frontDoor], [-.927, rearDoor]]) {
      const [, deckHeight, , radius] = sectionAt(z)
      const y = deckHeight - radius - .048
      line([onSkin(z - .062, y, .006), onSkin(z, y + .004, .016), onSkin(z + .067, y + .004, .008)],
        .012, black, false, part)
      line([onSkin(z - .061, y + .005, .013), onSkin(z, y + .009, .021), onSkin(z + .064, y + .011, .014)],
        .009, paint, false, part)
    }
  }

  addG30Cabin({ add, surface, line, sides, materials, deckAt })

  const blue = metal('#2778bf', { roughness: .35 })
  function badge(z, y, tilt, partId) {
    for (const [radius, layer, material, start, sweep] of [
      [.037, 0, chrome, 0, Math.PI * 2],
      [.033, .001, black, 0, Math.PI * 2],
      ...[0, 1, 2, 3].map((quarter) => [
        .020, .002, quarter % 2 ? blue : materials.light, quarter * Math.PI / 2, Math.PI / 2,
      ]),
    ]) {
      const geometry = new THREE.CircleGeometry(radius, 28, start, sweep)
      const mesh = add(geometry, material, 0, y - Math.sin(tilt) * layer, z + Math.cos(tilt) * layer, partId)
      mesh.rotation.x = tilt
    }
  }

  badge(2.334, .874, -1.48, 'hood')
  badge(endZ(0, .861, false) - .006, .861, Math.PI, 'trunk')
  addG30Lights({
    add, surface, polygon, line, materials,
    frontZ: (x, y) => endZ(x, y, true),
    rearZ: (x, y) => endZ(x, y, false),
  })
  addG30Wheels({ add, sides, axles })
  return {
    car,
    highlight(selected, hovered) {
      for (const [partId, material] of panels) {
        const intensity = partId === selected ? .34 : partId === hovered ? .16 : 0
        material.emissive.copy(accent)
        material.emissiveIntensity = intensity
        material.color.copy(carbonQuartz).lerp(accent, intensity * .54)
      }
    },
  }
}
