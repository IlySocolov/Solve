import { useState } from 'react'
import { Button, Details, Dialog, Field, Form, Panel, RowButton, Table, TextField } from './AdminUI.jsx'
import { dateLabel, formValues } from './adminApi.js'

export function AnnouncementDialog({ companies, close, mutate }) {
  return <Dialog title="Отправить уведомление в сервис" onClose={close}>
    <Form cancel={close} submitLabel="Отправить" submit={async (event) => {
      const { recipient, title, message } = formValues(event)
      await mutate('announcements', 'POST', { title: title.trim(), message: message.trim(),
        ...(recipient === 'all' ? {} : { tenantId: recipient }) }, 'Уведомление отправлено в сервис')
      close()
    }}>
      <Field label="Получатели" full><select name="recipient" className="pa-input" defaultValue="" required>
        <option value="" disabled>Выберите получателей</option>
        <option value="all">Все компании</option>
        {companies.filter(({ status }) => status !== 'archived').map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
      </select></Field>
      <Field name="title" label="Тема" required maxLength={120} full />
      <TextField name="message" label="Сообщение" required maxLength={2000} />
    </Form>
  </Dialog>
}

export function PlatformAnnouncements({ announcements, companies, onNew }) {
  const [selected, setSelected] = useState(null)
  const recipient = (record) => record.tenantId
    ? record.tenantName || companies.find(({ id }) => id === record.tenantId)?.name || 'Компания' : 'Все компании'
  return <Panel title="Уведомления в сервисе" action={<Button variant="primary" icon="bell" onClick={onNew}>Отправить уведомление</Button>}>
    <Table rowKey={({ id }) => id} rows={announcements} empty="Уведомлений пока нет" columns={[
      { key: 'title', label: 'Сообщение', render: (record) => <>
        <RowButton aria-label={`Открыть уведомление ${record.title}`} onClick={() => setSelected(record)}>{record.title}</RowButton>
        <small>{record.message}</small>
      </> },
      { key: 'tenantId', label: 'Получатели', render: recipient },
      { key: 'createdAt', label: 'Отправлено', render: (record) => dateLabel(record.createdAt, true) },
    ]} />
    {selected && <Dialog title={selected.title} onClose={() => setSelected(null)}>
      <Details data={[
        ['Получатели', recipient(selected)], ['Отправлено', dateLabel(selected.createdAt, true)],
      ]} />
      <p className="pa-support-message">{selected.message}</p>
    </Dialog>}
  </Panel>
}
