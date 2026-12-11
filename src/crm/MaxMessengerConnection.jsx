import { useEffect, useRef, useState } from 'react'
import { api } from './data.js'

export const maxConnectionPath = '/messengers/max-connection'
const pollDelay = 1800
const pollingStatuses = new Set(['starting', 'pending', 'reconnecting'])
const pairingStatuses = new Set(['starting', 'pending'])
const noAccess = 'У вашей учётной записи нет доступа к подключению MAX.'
const time = new Intl.DateTimeFormat('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })
const statuses = {
  idle: ['Не подключён', 'neutral'],
  starting: ['Подключение…', 'amber'],
  pending: ['Ожидает подтверждения', 'amber'],
  connected: ['Подключён', 'green'],
  reconnecting: ['Восстанавливаем соединение…', 'amber'],
  error: ['Ошибка подключения', 'red'],
  expired: ['QR-код истёк', 'neutral'],
}

function PairingQr({ value }) {
  const [encoded, setEncoded] = useState(null)
  useEffect(() => {
    let active = true
    import('./vendor/uqr-0.1.2.mjs').then(({ encode }) => {
      if (!active) return
      const { size, data } = encode(value, { ecc: 'M', border: 4 })
      const path = data.flatMap((row, y) => row.map((dark, x) => dark ? 'M' + x + ' ' + y + 'h1v1h-1z' : '')).join('')
      setEncoded({ value, size, path })
    }).catch(() => { if (active) setEncoded({ value, error: true }) })
    return () => { active = false }
  }, [value])

  const qr = encoded?.value === value ? encoded : null
  if (!qr) return <p role="status">Готовим QR-код…</p>
  if (qr.error) return <p className="crm-messenger-max-error" role="alert">QR-код не загрузился. Отмените подключение и создайте новый QR-код.</p>
  return <svg className="crm-messenger-max-qr" viewBox={`0 0 ${qr.size} ${qr.size}`} role="img"
    aria-label="QR-код входа в MAX" shapeRendering="crispEdges">
    <rect width={qr.size} height={qr.size} fill="#fff" />
    <path d={qr.path} fill="#000" />
  </svg>
}

export default function MaxMessengerConnection({ account, onConnectionChange, onDisconnected }) {
  const [snapshot, setSnapshot] = useState(null)
  const [ownsPairing, setOwnsPairing] = useState(false)
  const [refreshVersion, setRefreshVersion] = useState(0)
  const [readError, setReadError] = useState('')
  const [writeError, setWriteError] = useState('')
  const [forbidden, setForbidden] = useState(false)
  const [operation, setOperation] = useState('')
  const [confirmDisconnect, setConfirmDisconnect] = useState(false)
  const [expiredAt, setExpiredAt] = useState(null)
  const writing = useRef(null)
  const accountId = account?.id
  const managed = snapshot?.accounts?.find(({ id }) => id === accountId)
  const attempt = snapshot?.pairing
  const matchingAttempt = Boolean(attempt && (attempt.targetAccountId ?? undefined) === accountId)
  const pending = pairingStatuses.has(attempt?.status)
  const otherAttempt = pending && !matchingAttempt
  const connection = matchingAttempt && attempt.status !== 'idle' && (pending || ownsPairing) ? attempt : managed
  const status = snapshot ? connection?.status ?? 'idle' : undefined
  const attemptId = matchingAttempt ? attempt?.attemptId : undefined
  const expiresAt = matchingAttempt ? attempt?.expiresAt : undefined
  const pairing = pairingStatuses.has(status)
  const expired = pairing && Number.isFinite(expiresAt) && expiredAt === expiresAt
  const polling = (pollingStatuses.has(status) && !expired) || otherAttempt
  const accountName = account?.name || managed?.accountName || snapshot?.accounts?.find(({ id }) => id === attempt?.accountId)?.accountName
  const mayStart = Boolean(snapshot && (!account || managed) && !otherAttempt && (!pairing || expired))
  const visibleStatus = operation === 'start' ? 'starting' : expired ? 'expired' : status
  const badge = statuses[visibleStatus]

  useEffect(() => () => writing.current?.abort(), [])

  useEffect(() => {
    if (!pairing || !Number.isFinite(expiresAt)) return
    const timer = window.setTimeout(() => setExpiredAt(expiresAt), Math.max(0, expiresAt - Date.now()))
    return () => window.clearTimeout(timer)
  }, [pairing, expiresAt])

  useEffect(() => {
    if (forbidden || operation || (status && !polling)) return
    const controller = new AbortController()
    let timer

    async function refresh() {
      try {
        const current = await api(maxConnectionPath, { signal: controller.signal, cache: 'no-store' })
        if (controller.signal.aborted) return
        setSnapshot(current)
        setReadError('')
        const currentAttempt = current.pairing
        if (pairingStatuses.has(currentAttempt?.status) && (currentAttempt.targetAccountId ?? undefined) === accountId) setOwnsPairing(true)
        if (pending && currentAttempt?.status === 'connected') onConnectionChange?.()
        if (pairingStatuses.has(currentAttempt?.status) || current.accounts?.some(({ id, status: state }) =>
          id === accountId && pollingStatuses.has(state))) timer = window.setTimeout(refresh, pollDelay)
      } catch (error) {
        if (controller.signal.aborted) return
        if (error.status === 401 || error.status === 403) {
          setForbidden(true)
          setSnapshot(null)
          return
        }
        setReadError(polling ? 'Не удалось проверить статус MAX. Сервис повторит проверку.' : 'Не удалось проверить подключение MAX.')
        if (polling) timer = window.setTimeout(refresh, Math.max(pollDelay, (error.retryAfter ?? 0) * 1000))
      }
    }

    if (status) timer = window.setTimeout(refresh, pollDelay)
    else void refresh()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [accountId, forbidden, onConnectionChange, operation, pending, polling, refreshVersion, status])

  async function change(kind) {
    if (forbidden || writing.current || (kind === 'cancel' && !attemptId) || (kind === 'disconnect' && !accountId)) return
    const controller = new AbortController()
    writing.current = controller
    setOperation(kind)
    setWriteError('')
    try {
      const path = kind === 'cancel' ? `${maxConnectionPath}/pairing/${encodeURIComponent(attemptId)}`
        : kind === 'disconnect' ? `${maxConnectionPath}/accounts/${encodeURIComponent(accountId)}` : maxConnectionPath
      const next = await api(path, kind === 'start'
        ? { method: 'POST', body: accountId ? { accountId } : {}, signal: controller.signal }
        : { method: 'DELETE', signal: controller.signal })
      if (!controller.signal.aborted) {
        setSnapshot(next)
        if (kind === 'start') setOwnsPairing(true)
        if (kind === 'cancel') setOwnsPairing(false)
        setReadError('')
        setConfirmDisconnect(false)
        if (kind === 'disconnect' && !next.accounts?.some(({ id }) => id === accountId)) {
          onConnectionChange?.()
          onDisconnected?.()
        } else if (kind === 'start' && next.pairing?.status === 'connected') onConnectionChange?.()
      }
    } catch (error) {
      if (!controller.signal.aborted) {
        if (error.status === 401 || error.status === 403) {
          setForbidden(true)
          setSnapshot(null)
        } else setWriteError(error.status < 500 && error.message
          ? error.message : 'Не удалось подтвердить действие. Проверьте статус подключения MAX перед повтором.')
      }
    } finally {
      writing.current = null
      if (!controller.signal.aborted) setOperation('')
    }
  }

  function retryStatus() {
    setSnapshot(null)
    setReadError('')
    setWriteError('')
    setConfirmDisconnect(false)
    setRefreshVersion(value => value + 1)
  }

  if (forbidden) return <p className="crm-messenger-max-error" role="alert">{noAccess}</p>
  const qr = status === 'pending' && !expired && attemptId && connection?.qrUrl
  const blocked = Boolean(operation || writeError)
  const canStart = mayStart && status !== 'reconnecting'
  const canDisconnect = Boolean(managed && !pairing)
  return <section className="crm-messenger-account-panel" aria-label="Статус подключения MAX">
    {badge && <div role="status" className="crm-messenger-account-status">
      <span className={`crm-badge ${badge[1]}`}>{badge[0]}</span>
      {(account || connection?.status === 'connected') && accountName && <strong>{accountName}</strong>}
    </div>}
    {!status && !readError && <p role="status">Проверяем подключение…</p>}
    {readError && <p className="crm-messenger-max-error" role="alert">{readError}</p>}
    {writeError && <p className="crm-messenger-max-error" role="alert">{writeError}</p>}
    {(writeError || (readError && !polling)) && <div className="crm-messenger-account-actions">
      <button type="button" className="btn ghost" onClick={retryStatus}>Проверить статус</button>
    </div>}
    {snapshot && account && !managed && <p role="status">Аккаунт MAX уже отключён.</p>}
    {otherAttempt && <p role="status">Сначала завершите начатое подключение другого аккаунта MAX.</p>}
    {status === 'error' && <p role="alert" className="crm-messenger-max-error">
      {connection?.error || 'Не удалось подключить MAX. Создайте новый QR-код.'}
    </p>}
    {pairing && !expired && <>
      {qr ? <>
        <p>Откройте MAX на телефоне, отсканируйте QR-код и подтвердите вход.</p>
        <PairingQr value={qr} />
        {Number.isFinite(expiresAt) && <p className="crm-messenger-max-expiry">Действует до {time.format(expiresAt)}</p>}
      </> : <p>{attemptId ? 'Получаем QR-код…' : 'Подключение запущено в другом окне. Ожидаем подтверждения.'}</p>}
      {attemptId && <div className="crm-messenger-account-actions">
        <button type="button" className="btn ghost" disabled={blocked} onClick={() => void change('cancel')}>
          {operation === 'cancel' ? 'Отменяем…' : 'Отменить подключение'}
        </button>
      </div>}
    </>}
    {canDisconnect && confirmDisconnect ? <div className="crm-messenger-account-confirm">
      <p>Отключить аккаунт «{accountName}» в этом филиале?</p>
      <div className="crm-messenger-account-actions">
        <button type="button" className="btn solid" disabled={blocked} onClick={() => void change('disconnect')}>
          {operation === 'disconnect' ? 'Отключаем…' : 'Подтвердить отключение'}
        </button>
        <button type="button" className="btn ghost" disabled={Boolean(operation)} onClick={() => setConfirmDisconnect(false)}>Отмена</button>
      </div>
    </div> : (canStart || canDisconnect) && <div className="crm-messenger-account-actions" data-manage={canDisconnect || undefined}>
      {canStart && <button type="button" className="btn solid" disabled={blocked} onClick={() => void change('start')}>
        {operation === 'start' ? 'Получаем QR-код…' : account ? 'Переподключить' : expired || status === 'error' ? 'Создать новый QR-код'
          : status === 'connected' ? 'Подключить ещё один аккаунт' : 'Подключить по QR-коду'}
      </button>}
      {canDisconnect && <button type="button" className="btn ghost" disabled={blocked} onClick={() => setConfirmDisconnect(true)}>
        Отключить
      </button>}
    </div>}
  </section>
}
