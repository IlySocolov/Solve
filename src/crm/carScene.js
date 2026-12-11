import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js'
import { createG30 } from './g30-model.js'

export function mountCarScene(canvas, onPick) {
  const renderer = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.06

  const scene = new THREE.Scene()
  const room = new RoomEnvironment()
  const pmrem = new THREE.PMREMGenerator(renderer)
  const reflections = pmrem.fromScene(room, .06)
  scene.environment = reflections.texture
  scene.environmentIntensity = 1.12
  room.dispose()
  pmrem.dispose()
  const camera = new THREE.PerspectiveCamera(35, 1, .1, 45)
  camera.position.set(5.38, 2.38, 5.83)
  const controls = new OrbitControls(camera, canvas)
  controls.target.set(0, .65, 0)
  controls.enablePan = false
  controls.enableZoom = false
  canvas.style.touchAction = 'pan-y'
  controls.enableDamping = !window.matchMedia('(prefers-reduced-motion: reduce)').matches
  controls.minPolarAngle = .37
  controls.maxPolarAngle = Math.PI * .48
  controls.update()

  scene.add(new THREE.HemisphereLight('#e6efff', '#42454a', 1.26))
  const light = new THREE.DirectionalLight('#f9fcff', 2.26)
  light.position.set(4, 7, 5)
  scene.add(light)
  const rimLight = new THREE.DirectionalLight('#d4e3ff', 1.64)
  rimLight.position.set(-4, 5, -4)
  scene.add(rimLight)
  const grid = new THREE.GridHelper(15, 30, '#738652', '#455843')
  grid.material.transparent = true
  grid.material.opacity = .14
  scene.add(grid)
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(3.7, 6.8), new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    vertexShader: 'varying vec2 point; void main() { point = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: 'varying vec2 point; void main() { float strength = 1.0 - smoothstep(0.31, 1.0, length(point)); gl_FragColor = vec4(0.0, 0.0, 0.0, strength * .58); }',
  }))
  shadow.rotation.x = -Math.PI / 2
  shadow.position.y = .004
  scene.add(shadow)
  const model = createG30()
  scene.add(model.car)

  const ray = new THREE.Raycaster()
  const point = new THREE.Vector2()
  let selected = ''
  let hovered = ''
  let start = null

  function partAt(event) {
    const bounds = canvas.getBoundingClientRect()
    point.set((event.clientX - bounds.left) / bounds.width * 2 - 1, 1 - (event.clientY - bounds.top) / bounds.height * 2)
    ray.setFromCamera(point, camera)
    const hit = ray.intersectObject(model.car, true)[0]
    return hit?.object.userData.partId || ''
  }

  function setHover(part) {
    if (hovered === part) return
    hovered = part
    canvas.classList.toggle('is-part-hover', !!part)
    model.highlight(selected, hovered)
  }

  const moved = (event) => {
    if (!event.buttons) setHover(partAt(event))
  }
  const leave = () => setHover('')
  const down = (event) => { start = event.isPrimary && event.button === 0 ? [event.clientX, event.clientY] : null }
  const up = (event) => {
    if (start && Math.hypot(event.clientX - start[0], event.clientY - start[1]) < 6) {
      const part = partAt(event)
      if (part) onPick(part)
    }
    start = null
  }
  canvas.addEventListener('pointermove', moved)
  canvas.addEventListener('pointerleave', leave)
  canvas.addEventListener('pointerdown', down)
  canvas.addEventListener('pointerup', up)

  const observer = new ResizeObserver(() => {
    const width = canvas.clientWidth
    const height = canvas.clientHeight
    if (!width || !height) return
    camera.aspect = width / height
    camera.zoom = Math.min(1.19, camera.aspect * 1.16)
    camera.updateProjectionMatrix()
    renderer.setSize(width, height, false)
  })
  observer.observe(canvas)
  renderer.setAnimationLoop(() => {
    controls.update()
    renderer.render(scene, camera)
  })

  return {
    select(part) {
      selected = part
      model.highlight(selected, hovered)
    },
    turn(angle) {
      setHover('')
      const offset = camera.position.clone().sub(controls.target)
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle)
      camera.position.copy(controls.target).add(offset)
      controls.update()
    },
    dispose() {
      renderer.setAnimationLoop(null)
      observer.disconnect()
      controls.dispose()
      canvas.removeEventListener('pointermove', moved)
      canvas.removeEventListener('pointerleave', leave)
      canvas.removeEventListener('pointerdown', down)
      canvas.removeEventListener('pointerup', up)
      const materials = new Set()
      const geometries = new Set()
      scene.traverse((object) => {
        if (object.geometry) geometries.add(object.geometry)
        if (object.material) materials.add(object.material)
      })
      for (const geometry of geometries) geometry.dispose()
      for (const material of materials) material.dispose()
      reflections.dispose()
      renderer.dispose()
    },
  }
}
