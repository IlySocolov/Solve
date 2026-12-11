import { useId, useState } from 'react'
import CrmLoading from '../components/CrmLoading.jsx'
import { Button, Details, Dialog, Field, Form, Info, Panel, Status } from './AdminUI.jsx'
import { countLabel, dateLabel, formValues, platformRequest } from './adminApi.js'
import useAdminResources from './useAdminResources.js'

const connectionLabels = { active: 'Подключён', pending: 'Ожидает согласия в банке', inactive: 'Не подключён' }

function readCertificate(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.addEventListener('load', () => resolve(String(reader.result).split(',')[1]), { once: true })
    reader.addEventListener('error', () => reject(new Error('Не удалось прочитать сертификат.')), { once: true })
    reader.readAsDataURL(file)
  })
}

function SberConfigDialog({ connected, save, close }) {
  async function submit(event) {
    const { clientId, clientSecret, pfx, passphrase, ca } = formValues(event)
    if (!pfx?.size || pfx.size > 72 * 1024) throw new Error('Выберите сертификат .p12 или .pfx размером до 72 КБ.')
    if (ca?.size > 72 * 1024) throw new Error('Выберите файл цепочки TLS размером до 72 КБ.')
    await save({
      clientId: clientId.trim(),
      clientSecret,
      passphrase,
      pfxBase64: await readCertificate(pfx),
      ...(ca?.size ? { caPem: await ca.text() } : {}),
    })
  }

  return <Dialog title="Настройки СберБизнеса" onClose={close}>
    {connected && <Info>После сохранения данных подтвердите доступ к выписке заново.</Info>}
    <Form submit={submit} cancel={close}>
      <Field label="Client ID" name="clientId" autoComplete="off" inputMode="numeric" maxLength={40} required />
      <Field label="Client Secret" name="clientSecret" type="password" autoComplete="new-password" maxLength={1024} required />
      <Field label="Сертификат шифрования" name="pfx" type="file" accept=".p12,.pfx,application/x-pkcs12" required full />
      <Field label="Пароль сертификата" name="passphrase" type="password" autoComplete="new-password" maxLength={512} required full />
      <Field label="Цепочка доверенных TLS-сертификатов" name="ca" type="file" accept=".pem,.crt,.cer" hint="Необязательный файл в формате PEM." full />
    </Form>
  </Dialog>
}

export default function PlatformSberSettings({ ensureSession, notify }) {
  const { data, error, reload } = useAdminResources(['sber'], ensureSession)
  const settings = data?.sber
  const [dialog, setDialog] = useState('')
  const [authorizing, setAuthorizing] = useState(false)
  const [authorizationError, setAuthorizationError] = useState('')
  const redirectId = useId()
  const close = () => setDialog('')

  async function mutate(path, body) {
    try {
      return await platformRequest(`sber/${path}`, 'POST', body)
    } catch (reason) {
      if (reason.status === 401) ensureSession()
      throw reason
    }
  }

  async function updateConnection(path, body, message) {
    await mutate(path, body)
    close()
    setAuthorizationError('')
    reload()
    notify(message)
  }

  async function authorize() {
    setAuthorizing(true)
    setAuthorizationError('')
    try {
      const { url } = await mutate('authorize', {})
      const address = new URL(url, window.location.origin)
      if (address.origin !== 'https://sbi.sberbank.ru:9443' || address.pathname !== '/ic/sso/api/v2/oauth/authorize' ||
          address.username || address.password) {
        throw new Error('Ссылка для подключения СберБизнеса недоступна.')
      }
      window.location.assign(address.href)
    } catch (reason) {
      setAuthorizationError(reason.message || 'Не удалось начать подключение.')
      setAuthorizing(false)
    }
  }

  async function copyRedirect() {
    try {
      await navigator.clipboard.writeText(settings.redirectUri)
      notify('Redirect URI скопирован')
    } catch {
      notify('Выделите адрес и скопируйте его')
    }
  }

  const status = settings?.connected ? 'active' : settings?.configured ? 'pending' : 'inactive'
  const result = settings?.lastSyncResult
  return <>
    <Panel title="СберБизнес" description="Сверка оплат подписок по банковской выписке"
      action={settings && <Status value={status} labels={connectionLabels} />}>
      {error ? <div className="pa-section-form">
        <Info>Статус СберБизнеса недоступен.</Info>
        <div className="pa-form-actions"><Button onClick={reload}>Повторить</Button></div>
      </div> : !settings ? <CrmLoading label="Загрузка настроек СберБизнеса" /> : <div className="pa-section-form">
        {(settings.connected || settings.lastSyncAt) && <Details data={[
          ['Расчётный счёт', settings.accountEnding ? `•••• ${settings.accountEnding}` : null],
          ['Последняя сверка', dateLabel(settings.lastSyncAt, true)],
          ...(result ? [
            ['Новые поступления', countLabel(result.imported)],
            ['Сопоставлено со счетами', countLabel(result.matched)],
            ['Требуют сверки', countLabel(result.unmatched)],
            ...(result.conflicts ? [['Возможные повторы', countLabel(result.conflicts)]] : []),
          ] : []),
        ]} />}
        {settings.redirectUri && <>
          <label className="pa-field" htmlFor={redirectId}><span>Redirect URI для СберБизнеса</span></label>
          <div className="pa-invitation">
            <input id={redirectId} className="pa-input" value={settings.redirectUri} readOnly onFocus={(event) => event.target.select()} />
            <Button icon="copy" onClick={copyRedirect}>Копировать</Button>
          </div>
        </>}
        {!settings.available && <Info>Подключение СберБизнеса недоступно на этом сервере.</Info>}
        {settings.available && <div className="pa-form-actions">
          {settings.configured && !settings.connected && <Button variant="primary" icon="link" disabled={authorizing} onClick={authorize}>
            {authorizing ? 'Подключение…' : 'Подключить в СберБизнесе'}
          </Button>}
          <Button icon="lock" disabled={authorizing} onClick={() => setDialog('config')}>
            {settings.configured ? 'Изменить настройки' : 'Ввести данные подключения'}
          </Button>
          {settings.connected && <Button onClick={() => setDialog('disconnect')}>Отключить</Button>}
          {(authorizationError || settings.lastError) && <p className="pa-error" role="alert">{authorizationError || settings.lastError}</p>}
        </div>}
      </div>}
    </Panel>
    {dialog === 'config' && <SberConfigDialog connected={settings?.connected} close={close}
      save={(body) => updateConnection('config', body, 'Настройки СберБизнеса сохранены')} />}
    {dialog === 'disconnect' && <Dialog title="Отключить СберБизнес?" description="Автоматическая сверка по банковской выписке остановится." onClose={close}>
      <Form cancel={close} submitLabel="Отключить" submit={() => updateConnection('disconnect', {}, 'СберБизнес отключён')} />
    </Dialog>}
  </>
}
