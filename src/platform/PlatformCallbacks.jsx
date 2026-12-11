import { useState } from 'react'
import { Button, LoadState, PageHeading, Panel, Table } from './AdminUI.jsx'
import { dateLabel, platformRequest } from './adminApi.js'
import useAdminResources from './useAdminResources.js'

const resources = ['callbacks']

export default function PlatformCallbacks({ ensureSession, notify }) {
  const [processing, setProcessing] = useState('')
  const state = useAdminResources(resources, ensureSession)
  const rows = state.data?.callbacks?.requests

  async function markHandled(id) {
    setProcessing(id)
    try {
      await platformRequest(`callbacks/${id}`, 'PATCH', {})
      state.reload()
      notify('Заявка отмечена как обработанная')
    } catch (error) {
      if (error.status === 401) ensureSession()
      if (error.status === 404) state.reload()
      notify(error.message)
    } finally {
      setProcessing('')
    }
  }

  return <>
    <PageHeading title="Обратные звонки" description="Заявки с сайта SOLVE" />
    {state.error || !rows ? <LoadState error={state.error} onRetry={state.reload} /> : <Panel>
      <Table rows={rows} rowKey={({ id }) => id} empty="Новых заявок нет" columns={[
        { key: 'createdAt', label: 'Получена', render: ({ createdAt }) => dateLabel(createdAt, true) },
        { key: 'name', label: 'Имя', render: ({ name }) => name || '—' },
        { key: 'phone', label: 'Телефон', render: ({ phone }) => <a href={`tel:${phone}`}>{phone}</a> },
        { key: 'actions', label: 'Действие', render: ({ id, phone }) => <Button variant="inline"
          aria-label={`Отметить обработанной заявку для ${phone}`} disabled={Boolean(processing)} onClick={() => markHandled(id)}>
          {processing === id ? 'Сохранение…' : 'Отметить обработанной'}
        </Button> },
      ]} />
    </Panel>}
  </>
}
