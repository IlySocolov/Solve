import * as THREE from 'three'

const mix = THREE.MathUtils.lerp
const bumper = 'front-bumper'
const rearBumper = 'rear-bumper'

function smoothOutline(points, density = 4) {
  const curve = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, 0)), true)
  return Array.from({ length: points.length * density }, (_, index) => {
    const point = curve.getPoint(index / (points.length * density))
    return [point.x, point.y]
  })
}

function oval(x, y, width, height, count = 24) {
  return Array.from({ length: count }, (_, index) => {
    const angle = index * Math.PI * 2 / count
    return [x + Math.cos(angle) * width / 2, y + Math.sin(angle) * height / 2]
  })
}

function scale(points, x, y, width, height) {
  return points.map(([px, py]) => [mix(x, px, width), mix(y, py, height)])
}

export function addG30Lights({ add, line, frontZ, rearZ, materials }) {
  const { black, chrome, grille, lens, light, paint, redLens, redLight } = materials
  const projectorGlass = lens.clone()
  projectorGlass.color.set('#56768b')
  projectorGlass.roughness = .16
  const reflector = chrome.clone()
  reflector.color.set('#788e9d')
  const fogLens = lens.clone()
  fogLens.color.set('#728c97')
  const smokedRed = redLens.clone()
  smokedRed.color.set('#310e17')
  const tailLight = redLight.clone()
  tailLight.emissiveIntensity *= .36
  const runningLight = light.clone()
  runningLight.emissiveIntensity *= .42
  const plateBacking = black.clone()
  plateBacking.color.set('#30373c')
  const honeycomb = grille.clone()
  honeycomb.color.set('#4d555e')
  honeycomb.metalness = .46
  honeycomb.roughness = .44
  const splitter = new THREE.MeshPhysicalMaterial({
    color: '#14181d', metalness: .35, roughness: .39,
    clearcoat: .62, clearcoatRoughness: .26, side: THREE.DoubleSide,
  })
  const batches = new Map()

  function face(zAt, direction, side = 1) {
    function project(x, y, offset) {
      return [x * side, y, zAt(x * side, y) + direction * offset]
    }

    function triangle(a, b, c, material, partId, bevel = false) {
      if (!batches.has(material)) batches.set(material, new Map())
      const groups = batches.get(material)
      if (!groups.has(partId)) groups.set(partId, { positions: [], normals: [] })
      const { positions, normals } = groups.get(partId)
      const facing = ((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) * side * direction
      const vertices = facing >= 0 ? [a, b, c] : [a, c, b]
      const world = vertices.map(([x, y, offset]) => project(x, y, offset))
      positions.push(...world.flat())
      if (bevel) {
        const first = new THREE.Vector3(...world[0])
        const n = new THREE.Vector3(...world[1]).sub(first)
          .cross(new THREE.Vector3(...world[2]).sub(first)).normalize().toArray()
        normals.push(...n, ...n, ...n)
        return
      }
      for (const [x, y] of world) {
        const dx = zAt(x + .002, y) - zAt(x - .002, y)
        const dy = zAt(x, y + .002) - zAt(x, y - .002)
        const length = Math.hypot(dx, dy, .004) * direction
        normals.push(-dx / length, -dy / length, .004 / length)
      }
    }

    return {
      panel(points, material, partId, offset = .007) {
        const contour = points.map(([x, y]) => new THREE.Vector2(x, y))
        const span = Math.max(...points.map(([x]) => x)) - Math.min(...points.map(([x]) => x))
        const count = Math.max(1, Math.ceil(span / .105))
        for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(contour, [])) {
          const a = contour[i]
          const b = contour[j]
          const c = contour[k]
          const point = (u, v) => [a.x + ((b.x - a.x) * u + (c.x - a.x) * v) / count,
            a.y + ((b.y - a.y) * u + (c.y - a.y) * v) / count, offset]
          for (let u = 0; u < count; u += 1) {
            for (let v = 0; v < count - u; v += 1) {
              triangle(point(u, v), point(u + 1, v), point(u, v + 1), material, partId)
              if (u + v + 1 < count) triangle(point(u + 1, v), point(u + 1, v + 1), point(u, v + 1), material, partId)
            }
          }
        }
      },
      band(outer, inner, material, partId, outerDepth, innerDepth) {
        for (let index = 0; index < outer.length; index += 1) {
          const next = (index + 1) % outer.length
          triangle([...outer[index], outerDepth], [...outer[next], outerDepth], [...inner[index], innerDepth], material, partId, true)
          triangle([...inner[index], innerDepth], [...outer[next], outerDepth], [...inner[next], innerDepth], material, partId, true)
        }
      },
      trim(points, radius, material, partId, offset = .016) {
        line(points.map(([x, y]) => project(x, y, offset)), radius, material, false, partId)
      },
    }
  }

  const nose = face(frontZ, 1)
  const tail = face(rearZ, -1)
  const mainIntake = smoothOutline([
    [-.545, .482], [-.525, .413], [-.474, .335], [-.413, .305], [0, .295],
    [.413, .305], [.474, .335], [.525, .413], [.545, .482], [0, .488],
  ], 3)
  const intakeBevel = scale(mainIntake, 0, .389, .981, .922)
  const intakeMouth = scale(mainIntake, 0, .389, .922, .793)
  nose.panel(intakeMouth, grille, bumper, .011)
  nose.band(mainIntake, intakeBevel, paint, bumper, .006, .023)
  nose.band(intakeBevel, intakeMouth, paint, bumper, .023, .015)

  const hexagon = [[-.5, 0], [-.27, -.5], [.27, -.5], [.5, 0], [.27, .5], [-.27, .5]]
  for (let row = 0; row < 8; row += 1) {
    const y = .323 + row * .019
    const halfOpening = mix(.428, .483, row / 7)
    for (let column = -7; column <= 7; column += 1) {
      const x = (column + (row % 2) * .5) * .066
      if (Math.abs(x) + .032 > halfOpening) continue
      const cell = hexagon.map(([horizontal, vertical]) => [x + horizontal * .067, y + vertical * .023])
      nose.band(cell, scale(cell, x, y, .78, .68), honeycomb, bumper, .015, .020)
    }
  }
  const radar = smoothOutline([
    [-.071, .365], [-.049, .353], [.049, .353], [.071, .365],
    [.071, .423], [.052, .437], [-.052, .437], [-.071, .423],
  ], 3)
  nose.panel(radar, black, bumper, .026)
  nose.band(radar, scale(radar, 0, .395, .87, .86), splitter, bumper, .029, .035)

  const lowerLip = smoothOutline([
    [-.805, .272], [-.752, .228], [-.525, .203], [-.315, .193], [0, .191],
    [.315, .193], [.525, .203], [.752, .228], [.805, .272], [.798, .225],
    [.735, .191], [.440, .157], [0, .146], [-.440, .157], [-.735, .191], [-.798, .225],
  ], 3)
  const lipRim = scale(lowerLip, 0, .197, .986, .74)
  nose.panel(lipRim, splitter, bumper, .042)
  nose.band(lowerLip, lipRim, splitter, bumper, .009, .042)
  for (const x of [-.318, -.155, .155, .318]) {
    nose.panel([[x - .013, .148], [x + .012, .145], [x + .011, .198], [x - .009, .200]],
      black, bumper, .046)
  }

  const plate = smoothOutline([[-.246, .506], [.246, .506], [.251, .564], [-.251, .564]], 3)
  nose.panel(plate, grille, bumper)
  nose.band(plate, scale(plate, 0, .535, .98, .87), black, bumper, .009, .015)
  nose.panel(scale(plate, 0, .535, .985, .86), plateBacking, bumper, .015)

  const licenseWell = smoothOutline([[-.35, .623], [-.307, .581], [.31, .581], [.35, .619], [.34, .744], [-.34, .744]])
  tail.panel(licenseWell, plateBacking, 'trunk', .005)
  tail.band(licenseWell, scale(licenseWell, 0, .665, .91, .74), black, 'trunk', .006, .008)
  tail.panel(plate.map(([x, y]) => [x, y + .127]), grille, 'trunk', .011)
  tail.panel(plate.map(([x, y]) => [.94 * x, y + .127]), plateBacking, 'trunk', .017)
  tail.trim([[-.326, .742], [-.16, .744], [0, .745], [.16, .744], [.326, .742]], .008, black, 'trunk', .009)
  tail.panel(smoothOutline([[-.805, .306], [-.731, .275], [.731, .275], [.805, .306],
    [.76, .385], [.55, .373], [0, .354], [-.55, .373], [-.76, .385]]), grille, rearBumper)
  tail.trim([[-.52, .346], [-.27, .329], [0, .327], [.27, .329], [.52, .346]], .007, black, rearBumper, .012)

  for (const [side, name] of [[1, 'left'], [-1, 'right']]) {
    const front = face(frontZ, 1, side)
    const rear = face(rearZ, -1, side)
    const frontFender = name + '-front-fender'
    const rearFender = name + '-rear-fender'

    const kidney = smoothOutline([
      [.027, .670], [.054, .632], [.109, .618], [.218, .620], [.292, .634], [.331, .665],
      [.361, .736], [.355, .774], [.306, .817], [.207, .825], [.104, .831], [.051, .817], [.031, .793],
    ])
    const grilleEdge = scale(kidney, .189, .729, .874, .825)
    const grilleBevel = scale(kidney, .189, .729, .93, .908)
    front.panel(kidney, black, bumper, .006)
    front.band(kidney, grilleBevel, chrome, bumper, .007, .020)
    front.band(grilleBevel, grilleEdge, reflector, bumper, .020, .010)
    for (let index = 0; index < 10; index += 1) {
      const x = .052 + index * .031
      const top = .813 - index * .0016 - Math.max(0, index - 7) * .012
      const bottom = .640 + Math.max(0, 2 - index) * .004 + Math.max(0, index - 6) * .009
      front.trim([[x - .003, bottom], [x + .003, mix(bottom, top, .55)], [x + .008, top]], .006, grille, bumper, .010)
      front.trim([[x - .004, bottom + .003], [x + .002, mix(bottom, top, .55)], [x + .006, top - .003]],
        .0024, reflector, bumper, .016)
    }

    const housing = smoothOutline([
      [.353, .714], [.391, .689], [.492, .675], [.607, .673], [.719, .690],
      [.795, .716], [.836, .748], [.846, .770], [.820, .782], [.729, .777], [.594, .761], [.368, .773],
    ])
    const lensEdge = scale(housing, .587, .730, .963, .887)
    front.panel(housing, black, frontFender, .008)
    front.band(housing, lensEdge, reflector, frontFender, .009, .014)
    front.panel(lensEdge, lens, frontFender, .013)
    front.trim([[.368, .764], [.430, .756], [.577, .749], [.729, .768], [.808, .772]],
      .0034, reflector, frontFender, .018)

    for (const [x, y, lensWidth] of [[.483, .719, .057], [.655, .727, .063]]) {
      const socket = oval(x, y, lensWidth, .052)
      const glass = oval(x, y, lensWidth * .69, .036)
      front.panel(socket, black, frontFender, .018)
      front.band(socket, glass, reflector, frontFender, .019, .028)
      front.panel(glass, projectorGlass, frontFender, .025)
      front.panel(oval(x + .006, y + .005, .014, .010), fogLens, frontFender, .030)
      front.trim([
        [x - .062, y + .022], [x - .055, y + .005], [x - .034, y - .023],
        [x + .019, y - .025], [x + .049, y - .004], [x + .062, y + .020],
      ], .0042, runningLight, frontFender, .032)
    }
    front.panel([[.743, .715], [.799, .737], [.822, .753], [.797, .757], [.746, .739]],
      fogLens, frontFender, .019)
    for (let index = 0; index < 4; index += 1) {
      const x = .754 + index * .012
      front.trim([[x, .723 + index * .006], [x + .020, .741 + index * .003]],
        .0022, reflector, frontFender, .022)
    }

    const sideIntake = smoothOutline([[.534, .503], [.652, .516], [.770, .504], [.833, .485],
      [.805, .335], [.768, .288], [.651, .276], [.613, .325], [.570, .398]], 4)
    const sideMouth = scale(sideIntake, .705, .408, .834, .86)
    front.panel(sideMouth, grille, bumper, .011)
    front.band(sideIntake, sideMouth, splitter, bumper, .009, .025)
    for (const y of [.325, .349, .374, .400, .425]) {
      const x = mix(.679, .603, (y - .325) / .100)
      front.trim([[x, y], [.729, y - .003], [.783, y + .009]], .004, black, bumper, .017)
    }
    const lampBar = [[.601, .477], [.776, .465], [.783, .442], [.613, .451]]
    front.panel(lampBar, black, bumper, .022)
    for (let index = 0; index < 5; index += 1) {
      const x = .615 + index * .031
      const y = .466 - index * .002
      front.panel([[x, y], [x + .024, y - .002], [x + .023, y - .015], [x + .001, y - .013]],
        runningLight, bumper, .026)
    }
    const washer = smoothOutline([[.628, .589], [.683, .596], [.706, .622], [.653, .627]], 3)
    front.band(washer, scale(washer, .666, .607, .95, .90), black, bumper, .0025, .0030)

    const rearGroup = [
      [[.301, .805], [.349, .769], [.584, .755], [.611, .758], [.604, .848], [.448, .835], [.337, .829]],
      [[.615, .757], [.687, .763], [.781, .794], [.853, .830], [.880, .859], [.879, .886], [.836, .893],
        [.775, .891], [.686, .875], [.61, .852]],
    ]
    for (const [index, points] of rearGroup.entries()) {
      const part = index ? rearFender : 'trunk'
      const perimeter = smoothOutline(points)
      const inner = scale(perimeter, index ? .739 : .485, .815, .965, .87)
      rear.panel(perimeter, black, part, .009)
      rear.band(perimeter, inner, redLens, part, .011, .020)
      rear.panel(inner, smokedRed, part, .018)
    }
    rear.trim([[.335, .808], [.453, .800], [.599, .788]], .004, redLens, 'trunk', .026)
    rear.trim([[.349, .790], [.453, .777], [.599, .772]], .005, tailLight, 'trunk', .026)
    rear.trim([[.377, .811], [.430, .812], [.488, .807]], .004, fogLens, 'trunk', .026)
    rear.trim([[.624, .776], [.699, .784], [.772, .805], [.815, .834], [.846, .860]],
      .0063, tailLight, rearFender, .026)
    rear.trim([[.622, .800], [.697, .808], [.757, .826], [.794, .851]],
      .0048, redLens, rearFender, .026)
    rear.trim([[.626, .825], [.691, .836], [.746, .853]], .0048, redLens, rearFender, .026)
    rear.panel(smoothOutline([[.641, .451], [.685, .445], [.790, .464], [.812, .476],
      [.800, .490], [.693, .476]]), redLens, rearBumper, .009)

    const tip = smoothOutline([[.548, .302], [.708, .301], [.755, .356], [.729, .374], [.566, .370], [.535, .353]])
    const exhaustOpening = scale(tip, .647, .338, .82, .70)
    rear.panel(tip, grille, rearBumper, .011)
    rear.band(tip, scale(tip, .647, .338, .93, .86), reflector, rearBumper, .012, .023)
    rear.band(scale(tip, .647, .338, .93, .86), exhaustOpening, chrome, rearBumper, .023, .019)
  }

  for (const [material, groups] of batches) {
    for (const [partId, { positions, normals }] of groups) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
      add(geometry, material, 0, 0, 0, partId)
    }
  }
}
