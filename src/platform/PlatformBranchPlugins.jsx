import { useRef, useState } from 'react'
import { isBranchPluginKey } from '../../shared/branch-plugins.mjs'
import { Empty, Field, LoadState, Panel, Table } from './AdminUI.jsx'
import { branchEnterpriseLabels, platformRequest } from './adminApi.js'
import useAdminResources from './useAdminResources.js'

const statuses = {
  unavailable: ['Недоступен', ''],
  disabled: ['Выключен', ''],
  needs_setup: ['Нужна настройка', 'amber'],
  ready: ['Готов', 'green'],
  error: ['Ошибка', 'red'],
}

function PluginStatus({ status }) {
  const [label, tone] = statuses[status] ?? ['Состояние неизвестно', '']
  return <span className={`pa-badge ${tone}`}>{label}</span>
}

function BranchPluginList({ companyId, branch, canEdit, ensureSession, notify }) {
  const path = `companies/${companyId}/branches/${branch.id}/plugins`
  const resource = useAdminResources([path], ensureSession)
  const fetched = resource.data?.[path]
  const [saved, setSaved] = useState(null)
  const [updating, setUpdating] = useState(false)
  const [error, setError] = useState('')
  const changing = useRef(false)
  const plugins = ((saved?.previous === fetched ? saved?.result : fetched)?.plugins ?? []).filter(({ key }) => isBranchPluginKey(key))

  async function change(plugin, enabled) {
    if (changing.current) return
    changing.current = true
    setUpdating(true)
    setError('')
    try {
      const result = await platformRequest(`${path}/${plugin.key}`, 'PATCH', { enabled })
      setSaved({ previous: fetched, result })
      resource.reload()
      notify(`${plugin.label} · ${enabled ? 'включено' : 'выключено'} для филиала «${branch.name}»`)
    } catch (reason) {
      if (reason.status === 401) ensureSession()
      setError(reason.message || 'Не удалось изменить состояние плагина.')
      resource.reload()
    } finally {
      changing.current = false
      setUpdating(false)
    }
  }

  if (!fetched || resource.error) return <LoadState error={resource.error} onRetry={resource.reload} />
  return <Panel title={branch.name}>
    {error && <div className="pa-section-form"><p className="pa-error" role="alert">{error}</p></div>}
    <Table rows={plugins} rowKey={({ key }) => key} empty="Плагины пока недоступны" columns={[
      { key: 'label', label: 'Плагин', render: (plugin) => <span className="pa-cell-title"><strong>{plugin.label}</strong></span> },
      { key: 'status', label: 'Состояние', render: (plugin) => <PluginStatus status={plugin.status} /> },
      { key: 'enabled', label: 'Включение', last: true, render: (plugin) => canEdit
        ? <label className="pa-plugin-switch">
          <input type="checkbox" role="switch" aria-label={`Включение плагина «${plugin.label}»`}
            checked={plugin.enabled} disabled={updating} onChange={(event) => void change(plugin, event.target.checked)} />
          <span className="pa-plugin-switch-track" aria-hidden="true" />
          <span className="pa-plugin-switch-state" aria-hidden="true">{plugin.enabled ? 'Включён' : 'Выключен'}</span>
        </label>
        : plugin.enabled ? 'Включён' : 'Выключен' },
    ]} />
  </Panel>
}

export default function PlatformBranchPlugins({ company, branches, canEdit, ensureSession, notify }) {
  const [branchId, setBranchId] = useState('')
  const branch = branches.find(({ id }) => id === branchId) ?? branches.find(({ status }) => status === 'active') ?? branches[0]
  if (!branch) return <Panel title="Плагины"><Empty title="Филиалов пока нет" /></Panel>

  return <>
    <Panel title="Плагины" description="Включение открывает доступ к плагину в выбранном филиале. При выключении сохраняются настройки и история.">
      <div className="pa-section-form">
        <Field label="Филиал" full>
          <select className="pa-input" aria-label="Филиал" value={branch.id} onChange={(event) => setBranchId(event.target.value)}>
            {branches.map(({ id, name, enterprise, status }) => <option value={id} key={id}>
              {name} · {branchEnterpriseLabels[enterprise] ?? 'Автосервис'}{status === 'archived' ? ' · В архиве' : ''}
            </option>)}
          </select>
        </Field>
      </div>
    </Panel>
    <BranchPluginList key={branch.id} companyId={company.id} branch={branch}
      canEdit={canEdit && branch.status === 'active' && company.status === 'active'} ensureSession={ensureSession} notify={notify} />
  </>
}
