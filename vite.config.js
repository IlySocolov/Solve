import { env } from 'node:process'
import { Buffer } from 'node:buffer'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

const publicAssets = [
  'kuzovtech.webmanifest', 'solve-workspace.webmanifest',
  'brand/solve-icon.svg', 'brand/solve-logo.svg', 'brand/solve-logo-dark.svg',
  'icons/solve-tab-32.png', 'icons/solve-192.png', 'icons/solve-512.png', 'icons/kuzovtech-192.png',
  'icons/solve-install-192.png', 'icons/solve-install-512.png', 'icons/SOLVE.ico',
  'fonts/jura-variable.ttf', 'fonts/jura-report-medium.ttf', 'fonts/jura-report-bold.ttf',
  'kuzovtech-logo.webp', 'kuzovtech-logo.png', 'car-wash-logo.webp', 'car-wash-logo.png',
]

function offlineShell() {
  return {
    name: 'solve-offline-shell',
    apply: 'build',
    enforce: 'post',
    generateBundle: {
      order: 'post',
      handler(_output, bundle) {
        const worker = readFileSync(new URL('./public/kuzovtech-sw.js', import.meta.url), 'utf8')
        const marker = '/* build:precache */ null'
        const html = bundle['index.html']
        if (!html || html.type !== 'asset' || !worker.includes(marker)) this.error('Не удалось собрать оболочку SOLVE CRM.')
        const index = typeof html.source === 'string' ? html.source : Buffer.from(html.source).toString('utf8')
        const releaseMarker = '<meta name="solve-release" content="" />'
        const versionedIndex = index.replace(/^([ \t]*)<\/head>/m, (_, indent) => `${indent}  ${releaseMarker}\n${indent}</head>`)
        if (versionedIndex === index) this.error('Не удалось добавить версию оболочки SOLVE CRM.')
        const files = Object.keys(bundle).filter((name) => name.startsWith('assets/') && !name.endsWith('.map')).sort()
        const hash = createHash('sha256').update(worker).update(versionedIndex).update(JSON.stringify(files))
        for (const file of publicAssets) hash.update(readFileSync(new URL(`./public/${file}`, import.meta.url)))
        const version = hash.digest('hex').slice(0, 16)
        html.source = versionedIndex.replace(releaseMarker, `<meta name="solve-release" content="${version}" />`)
        const shell = `/assets/solve-shell-${version}.html`
        const precache = { version, shell, urls: [shell, ...files.map((file) => `/${file}`), ...publicAssets.map((file) => `/${file}`)] }
        this.emitFile({ type: 'asset', fileName: 'solve-release.json', source: JSON.stringify({ version }) })
        this.emitFile({ type: 'asset', fileName: shell.slice(1), source: html.source })
        this.emitFile({
          type: 'asset', fileName: 'kuzovtech-sw.js', source: worker.replace(marker, JSON.stringify(precache)),
        })
      },
    },
  }
}

const proxy = {
  '/api': {
    target: `http://127.0.0.1:${env.CRM_API_PORT || 3185}`,
    changeOrigin: false,
  },
}

export default defineConfig({
  envPrefix: [],
  build: { sourcemap: false },
  plugins: [react(), offlineShell()],
  server: { proxy },
  preview: { proxy },
})
