import { lazy, Suspense } from 'react'
import CrmLoading from './components/CrmLoading.jsx'

const App = lazy(() => import('./App.jsx'))
const PlatformAdmin = lazy(() => import('./platform/PlatformAdmin.jsx'))
const TenantPortal = lazy(() => import('./platform/TenantPortal.jsx'))
const CustomerApproval = lazy(() => import('./crm/CustomerApproval.jsx'))
const StaffAccessRoute = lazy(() => import('./crm/StaffAccessRoute.jsx'))
const WashStaffAccess = lazy(() => import('./crm/WashStaffAccess.jsx'))

export default function AppRoute({ platform, portal, approval, staffBranchId, staffHome }) {
  return <Suspense fallback={<CrmLoading mode="screen" label={platform ? 'Загрузка админ-панели' : 'Загрузка сервиса'} />}>
    {staffHome ? <WashStaffAccess /> : staffBranchId ? <StaffAccessRoute branchId={staffBranchId} />
      : platform ? <PlatformAdmin /> : portal ? <TenantPortal /> : approval ? <CustomerApproval /> : <App />}
  </Suspense>
}
