import { useEffect, useRef, useState } from 'react'
import { crmApiPath, requestCrm } from './data.js'

const bindingEndpoint = 'https://solveerp.ru/api/integrations/avito/oauth/browser'
const authorizationEndpoint = 'https://avito.ru/oauth'
export const avitoConnectionPath = '/integrations/avito'

export default function AvitoMessengerConnection({ account, onConnectionChange, onDisconnected }) {
  const route = crmApiPath(avitoConnectionPath)
  const [status, setStatus] = useState(null)
  const [error, setError] = useState('')
  const [operation, setOperation] = useState('')
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const connecting = useRef(null)
  const managed = status?.connections?.find(({ id }) => id === account?.id)
  const canConnect = Boolean(status?.enabled && (!account || managed))
  const canDisconnect = Boolean(managed)

  useEffect(() => {
    const controller = new AbortController()
    requestCrm(route, { signal: controller.signal, cache: 'no-store' }).then((result) => {
      if (!controller.signal.aborted) setStatus(result)
    }).catch(() => {
      if (!controller.signal.aborted) setError('Не удалось проверить подключение Avito.')
    })
    return () => {
      controller.abort()
      connecting.current?.abort()
    }
  }, [route])

  async function change(kind) {
    if (connecting.current) return
    const controller = new AbortController()
    connecting.current = controller
    setOperation(kind)
    setError('')
    try {
      if (kind === 'disconnect') {
        const next = await requestCrm(`${route}/accounts/${encodeURIComponent(account.id)}`, {
          method: 'DELETE', signal: controller.signal,
        })
        if (controller.signal.aborted) return
        setStatus(next)
        setConfirmDisconnect(false)
        onConnectionChange?.()
        onDisconnected?.()
        return
      }
      const { authorizationUrl, browserBinding } = await requestCrm(route + '/connect', {
        method: 'POST', body: account ? { connectionId: account.id } : {}, signal: controller.signal,
      })
      const destination = new URL(authorizationUrl)
      if (destination.origin + destination.pathname !== authorizationEndpoint || destination.username || destination.password ||
          browserBinding?.url !== bindingEndpoint || destination.searchParams.get('state') !== browserBinding.state) {
        throw new Error('Invalid Avito OAuth link')
      }
      const response = await fetch(bindingEndpoint, { method: 'POST', credentials: 'include', signal: controller.signal,
        headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ state: browserBinding.state, proof: browserBinding.proof }) })
      if (response.status !== 204) throw new Error('Avito browser binding was rejected')
      if (!controller.signal.aborted) window.location.assign(destination.href)
    } catch {
      if (!controller.signal.aborted) setError(kind === 'disconnect'
        ? 'Не удалось подтвердить отключение аккаунта Avito. Проверьте подключение перед повтором.'
        : 'Не удалось открыть авторизацию Avito. Попробуйте ещё раз.')
    } finally {
      if (!controller.signal.aborted) setOperation('')
      if (connecting.current === controller) connecting.current = null
    }
  }

  return <div className="crm-messenger-account-panel">
    {error && <p className="crm-messenger-notice" role="alert">{error}</p>}
    {!status && !error && <p role="status">Проверяем подключение…</p>}
    {status?.enabled === false && <p>Подключение Avito ещё не настроено на платформе.</p>}
    {status && account && !managed && <p role="status">Аккаунт Avito уже отключён.</p>}
    {managed && <div className="crm-messenger-account-status" role="status">
      <span className="crm-badge green">Подключён</span><strong>{account.name || managed.displayName}</strong>
    </div>}
    {status?.enabled && !account && <p>Войдите в нужный аккаунт Avito и подтвердите доступ SOLVE к сообщениям.</p>}
    {confirmDisconnect ? <div className="crm-messenger-account-confirm">
      <p>Отключить аккаунт «{account.name || managed?.displayName}» в этом филиале?</p>
      <div className="crm-messenger-account-actions">
        <button type="button" className="btn solid" disabled={Boolean(operation)} onClick={() => void change('disconnect')}>
          {operation === 'disconnect' ? 'Отключаем…' : 'Подтвердить отключение'}
        </button>
        <button type="button" className="btn ghost" disabled={Boolean(operation)} onClick={() => setConfirmDisconnect(false)}>Отмена</button>
      </div>
    </div> : (canConnect || canDisconnect) && <div className="crm-messenger-account-actions" data-manage={canDisconnect || undefined}>
      {canConnect && <button type="button" className="btn solid"
        disabled={Boolean(operation)} onClick={() => void change('connect')}>
        {operation === 'connect' ? 'Открываем Avito…' : account ? 'Переподключить' : 'Подключить аккаунт Avito'}
      </button>}
      {canDisconnect && <button type="button" className="btn ghost" disabled={Boolean(operation)}
        onClick={() => setConfirmDisconnect(true)}>Отключить</button>}
    </div>}
  </div>
}
