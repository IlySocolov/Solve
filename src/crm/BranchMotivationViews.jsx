import { lazy, Suspense, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'

const BranchStaffMotivation = lazy(() => import('./BranchStaffMotivation.jsx'))

export default function BranchMotivationViews({ endpoint, enterprise, onChanged, children }) {
  const [byEmployee, setByEmployee] = useState(false)
  if (!endpoint) return children
  return <>
    <div className="crm-segments" role="group" aria-label="Вид мотивации">
      <button type="button" aria-pressed={byEmployee} onClick={() => setByEmployee(true)}>По сотрудникам</button>
      <button type="button" aria-pressed={!byEmployee} onClick={() => setByEmployee(false)}>Каталог схем</button>
    </div>
    {byEmployee ? <Suspense fallback={<CrmLoading label="Загрузка мотивации" />}>
      <BranchStaffMotivation endpoint={endpoint} enterprise={enterprise} onChanged={onChanged} />
    </Suspense> : children}
  </>
}
