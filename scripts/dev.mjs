import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../', import.meta.url))
const apiPort = process.env.CRM_API_PORT || '3185'
const preview = process.argv[2] === 'preview'
const webPort = process.env.CRM_WEB_PORT || (preview ? '4173' : '5173')
const env = { ...process.env, CRM_API_PORT: apiPort, PORT: apiPort }
const options = { cwd: root, env, stdio: 'inherit', windowsHide: true }
const children = [
  spawn(process.execPath, ['server/index.mjs'], options),
  spawn(process.execPath, [
    'node_modules/vite/bin/vite.js', ...(preview ? ['preview'] : []),
    '--host', '127.0.0.1', '--port', webPort, '--strictPort',
  ], options),
]

let stopped = false
function stop(code) {
  if (stopped) return
  stopped = true
  process.exitCode = code
  for (const child of children) {
    if (child.exitCode === null && child.signalCode === null) child.kill()
  }
}

for (const child of children) {
  child.on('error', (reason) => {
    console.error(reason.message)
    stop(1)
  })
  child.on('exit', (code) => stop(code ?? 1))
}
process.on('SIGINT', () => stop(0))
process.on('SIGTERM', () => stop(0))
