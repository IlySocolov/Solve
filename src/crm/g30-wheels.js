import * as THREE from 'three'
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js'

function lathe(profile) {
  return new THREE.LatheGeometry(profile.map(([radius, offset]) => new THREE.Vector2(radius, offset)), 56)
}

function splitSpokes(radius) {
  const shapes = []
  for (let index = 0; index < 5; index += 1) {
    const angle = index * 2 * Math.PI / 5
    const along = new THREE.Vector2(Math.cos(angle), Math.sin(angle)).multiplyScalar(radius)
    const across = new THREE.Vector2(-Math.sin(angle), Math.cos(angle)).multiplyScalar(radius)
    for (const direction of [-1, 1]) {
      const points = [[.25, .02], [.37, .09], [.72, .19], [.95, .23], [.985, .15], [.73, .10], [.43, .025]]
        .map(([radial, tangential]) => new THREE.Vector2()
          .addScaledVector(along, radial).addScaledVector(across, tangential * direction))
      shapes.push(new THREE.Shape(points))
    }
  }
  const spokes = new THREE.ExtrudeGeometry(shapes, {
    depth: .014,
    bevelEnabled: true,
    bevelSize: .003,
    bevelThickness: .003,
    bevelSegments: 1,
    steps: 1,
  })
  const positions = spokes.getAttribute('position')
  for (let index = 0; index < positions.count; index += 1) {
    const distance = Math.hypot(positions.getX(index), positions.getY(index))
    positions.setZ(index, positions.getZ(index) + distance * .095)
  }
  spokes.computeVertexNormals()
  return spokes
}

export function addG30Wheels({ add, sides, axles }) {
  const rubber = new THREE.MeshStandardMaterial({ color: '#17191a', roughness: .9 })
  const barrel = new THREE.MeshStandardMaterial({ color: '#44494e', metalness: .58, roughness: .38 })
  const alloy = new THREE.MeshStandardMaterial({ color: '#b4bac1', metalness: .62, roughness: .3 })
  const brake = new THREE.MeshStandardMaterial({ color: '#777778', metalness: .47, roughness: .56 })
  const caliper = new THREE.MeshStandardMaterial({ color: '#334561', metalness: .25, roughness: .42 })
  const center = new THREE.MeshStandardMaterial({ color: '#283036', metalness: .4, roughness: .37 })
  const caliperShape = new RoundedBoxGeometry(.029, .080, .095, 2, .013)
  const nutShape = new THREE.CylinderGeometry(.009, .009, .007, 6)

  for (const { z, track, radius } of axles) {
    const rimRadius = radius * .717
    const width = z > 0 ? .243 : .258
    const halfWidth = width / 2
    const outerFace = halfWidth - .014
    const tireShape = lathe([
      [rimRadius - .016, -halfWidth + .015],
      [rimRadius + .017, -halfWidth + .006],
      [radius * .865, -halfWidth],
      [radius * .946, -halfWidth + .015],
      [radius * .987, -halfWidth + .036],
      [radius, -halfWidth + .055],
      [radius, halfWidth - .055],
      [radius * .987, halfWidth - .036],
      [radius * .946, halfWidth - .015],
      [radius * .865, halfWidth],
      [rimRadius + .017, halfWidth - .006],
      [rimRadius - .016, halfWidth - .015],
    ])
    const barrelShape = lathe([
      [rimRadius - .011, -.081], [rimRadius, -.081], [rimRadius, .067],
      [rimRadius - .011, .067], [rimRadius - .011, -.081],
    ])
    const lipShape = lathe([
      [rimRadius - .009, -.010], [rimRadius + .006, -.010], [rimRadius + .006, .002],
      [rimRadius + .003, .008], [rimRadius - .004, .009], [rimRadius - .009, .005],
      [rimRadius - .009, -.010],
    ])
    const spokeShape = splitSpokes(rimRadius)
    const rotorShape = new THREE.CylinderGeometry(rimRadius * .76, rimRadius * .76, .014, 48)
    const hubShape = new THREE.CylinderGeometry(rimRadius * .285, rimRadius * .32, .024, 32)
    const capShape = new THREE.CylinderGeometry(rimRadius * .113, rimRadius * .113, .008, 32)

    for (const [, side] of sides) {
      const x = side * track / 2
      const axial = (geometry, material, offset, y = radius, longitudinal = z) => {
        const mesh = add(geometry, material, x + side * offset, y, longitudinal)
        mesh.rotation.z = -side * Math.PI / 2
      }
      axial(tireShape, rubber, 0)
      axial(barrelShape, barrel, 0)
      axial(rotorShape, brake, outerFace - .062)
      const brakeCaliper = add(caliperShape, caliper, x + side * (outerFace - .051), radius + .108, z - .139)
      brakeCaliper.rotation.x = -.39

      axial(lipShape, alloy, outerFace)
      const spokes = add(spokeShape, alloy, x + side * (outerFace - .037), radius, z)
      spokes.rotation.y = side * Math.PI / 2
      axial(hubShape, alloy, outerFace - .014)
      axial(capShape, center, outerFace + .001)
      for (let index = 0; index < 5; index += 1) {
        const angle = index * 2 * Math.PI / 5
        axial(nutShape, barrel, outerFace, radius + Math.cos(angle) * .046, z + Math.sin(angle) * .046)
      }
    }
  }
}
