import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles/base.css'
import './styles/glass.css'
import './styles/dashboard.css'
import './styles/pages.css'
import './styles/crm.css'
import './styles/service-shell.css'
import './styles/service-theme.css'
import './styles/detailing-sections.css'
import AppRoute from './AppRoute.jsx'
import { WASH_STAFF_ORIGIN, washStaffManifestPath, washStaffPageRoute, washStaffPath } from '../shared/wash-staff-route.mjs'
import { lastWashStaffBranch } from './crm/wash-staff-branch-selection.js'

const pathname = window.location.pathname
const formerInspectionBranchId = /^\/t\/[a-z\d-]+\/b\/([a-f\d-]+)\/inspection-device\/?$/.exec(pathname)?.[1]
const staffBranchId = washStaffPageRoute.exec(pathname)?.[1]
const staffHome = window.location.origin === WASH_STAFF_ORIGIN && pathname === '/'
const rememberedStaffBranchId = staffHome ? lastWashStaffBranch() : null
const platform = /^\/admin(?:\/|$)/.test(pathname)
const portal = /^\/(?:t\/|login\/?$|invite\/?$|reset\/?$)/.test(pathname)
const workspacePath = /^\/t\/[a-z\d-]+\/b\/[a-f\d-]+\/?$/
const branch = workspacePath.test(pathname)
const approval = /^\/approval\/?$/.test(pathname)
const resume = pathname === '/login' && new URLSearchParams(window.location.search).get('workspace') === 'resume'
const manifest = document.querySelector('link[rel="manifest"]')
const lastWorkspaceKey = 'solve.last-workspace'

if (platform) {
  document.documentElement.dataset.solveArea = 'admin'
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#17171a')
}

function resumeWorkspace() {
  try {
    const last = localStorage.getItem(lastWorkspaceKey)
    if (last && workspacePath.test(last)) return last
  } catch {
    // A storage restriction leaves the sign-in page available.
  }
  return '/login'
}

if (staffBranchId || staffHome) {
  document.documentElement.dataset.solveArea = 'wash-staff'
  if (staffBranchId && manifest) manifest.href = washStaffManifestPath(staffBranchId)
  if (staffHome) manifest?.remove()
  document.title = 'SOLVE · Сотрудник'
  document.querySelector('meta[name="apple-mobile-web-app-title"]')?.setAttribute('content', 'SOLVE Сотрудник')
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', '#211f1e')
} else if (platform) {
  if (manifest && manifest.getAttribute('href') !== '/solve-admin.webmanifest') manifest.href = '/solve-admin.webmanifest'
} else if (branch) {
  if (manifest) manifest.href = '/solve-workspace.webmanifest'
  try {
    localStorage.setItem(lastWorkspaceKey, pathname)
  } catch {
    // Browsers may deny storage in private mode.
  }
} else if (portal || approval) {
  manifest?.remove()
}

if (formerInspectionBranchId) {
  window.location.replace(washStaffPath(formerInspectionBranchId) + window.location.search + window.location.hash)
} else if (rememberedStaffBranchId) {
  window.location.replace(washStaffPath(rememberedStaffBranchId))
} else if (resume) {
  window.location.replace(resumeWorkspace())
} else {
  createRoot(document.getElementById('root')).render(
    <StrictMode>
      <AppRoute platform={platform} portal={portal} approval={approval} staffBranchId={staffBranchId} staffHome={staffHome} />
    </StrictMode>,
  )
}

const installable = branch || (!staffHome && !platform && !portal && !approval)
if (import.meta.env.PROD && installable && window.isSecureContext && 'serviceWorker' in navigator) {
  window.addEventListener('load', async () => {
    try {
      const registration = await navigator.serviceWorker.register('/kuzovtech-sw.js', { updateViaCache: 'none' })
      let checkedAt = Date.now()
      function checkUpdate() {
        const now = Date.now()
        if (!navigator.onLine || registration.installing || now - checkedAt < 60_000) return
        checkedAt = now
        void registration.update().catch(() => {})
      }
      window.setInterval(checkUpdate, 5 * 60_000)
      window.addEventListener('online', checkUpdate)
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkUpdate()
      })
    } catch (error) {
      console.warn('Не удалось подготовить установку CRM.', error)
    }
  }, { once: true })
}
