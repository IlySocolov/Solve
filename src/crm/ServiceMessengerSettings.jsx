import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import Icon from '../components/Icon.jsx'
import AvitoMessengerConnection, { avitoConnectionPath } from './AvitoMessengerConnection.jsx'
import MaxMessengerConnection, { maxConnectionPath } from './MaxMessengerConnection.jsx'
import { api } from './data.js'
import { messengerAccountName } from './messengerAccountNames.js'
import avitoLogo from './messenger-icons/avito.svg'
import telegramLogo from './messenger-icons/telegram.svg'
import whatsappLogo from './messenger-icons/whatsapp.png'
import maxLogo from './messenger-icons/max.png'
import './service-messenger-settings.css'


const providers = [
  {
    id: 'avito',
    name: 'Avito',
    icon: avitoLogo,
  },
  {
    id: 'telegram',
    name: 'Telegram',
    icon: telegramLogo,
    steps: [
      'Создайте бота через @BotFather командой /newbot и получите токен.',
      'Для рабочего аккаунта включите Secretary Mode в @BotFather. В Telegram откройте «Настройки → Автоматизация чатов», подключите бота и выберите чаты и права.',
      'SOLVE проверяет токен и регистрирует HTTPS-вебхук через setWebhook. Для обычного бота клиент сначала открывает чат с ботом и пишет ему.',
    ],
    docs: [
      ['Создание бота', 'https://core.telegram.org/bots/tutorial#obtain-your-bot-token'],
      ['Боты для Telegram Business', 'https://core.telegram.org/api/bots/connected-business-bots'],
      ['Настройка вебхука', 'https://core.telegram.org/bots/api#setwebhook'],
    ],
  },
  {
    id: 'whatsapp',
    name: 'WhatsApp Business',
    icon: whatsappLogo,
    steps: [
      'Подготовьте бизнес-портфолио Meta и подтвердите рабочий номер в WhatsApp Business Platform. Для своей компании настройте Cloud API, идентификаторы аккаунта и номера, токен и HTTPS-вебхук сообщений.',
      'Для аккаунтов клиентов SOLVE владелец подтверждает подключение в официальном окне Meta Embedded Signup.',
      'Если номер уже работает в приложении WhatsApp Business, режим Coexistence позволяет оставить его в приложении и подключить API. Доступность для аккаунта и номера проверяет Meta.',
    ],
    docs: [
      ['Настройка Cloud API', 'https://developers.facebook.com/documentation/business-messaging/whatsapp/get-started'],
      ['Подключение аккаунтов клиентов', 'https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/version-5'],
      ['Подключение существующего номера', 'https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/onboarding-business-app-users'],
    ],
  },
  {
    id: 'max',
    name: 'MAX',
    icon: maxLogo,
    notice: 'SOLVE — независимый сервис. Сотрудники с доступом к Messenger в этом филиале увидят переписки подключённого профиля MAX.',
  },
]

const avitoOutcomes = {
  connected: 'Аккаунт Avito подключён.',
  denied: 'Доступ к Avito не подтверждён.',
  conflict: 'Профиль Avito уже закреплён за другим филиалом.',
  'different-account': 'В Avito выбран другой аккаунт. Войдите в аккаунт, который вы переподключаете.',
  failed: 'Не удалось подключить Avito. Попробуйте ещё раз.',
}

export default function ServiceMessengerSettings({ connections = [], onConnectionChange }) {
  const titleId = useId()
  const trigger = useRef(null)
  const opener = useRef(null)
  const dialog = useRef(null)
  const heading = useRef(null)
  const [selection, setSelection] = useState(null)
  const [accounts, setAccounts] = useState({})
  const [revision, setRevision] = useState(0)
  const [avitoOutcome] = useState(() => {
    const outcome = new URLSearchParams(window.location.search).get('avito')
    return Object.hasOwn(avitoOutcomes, outcome) ? avitoOutcomes[outcome] : ''
  })
  const provider = selection?.provider
  const account = selection?.account
  const inboxAccounts = JSON.stringify(connections.filter(({ demo }) => !demo)
    .map(({ id, name }) => [id, name]).sort())
  const configured = providers.flatMap((channel) => {
    const entries = accounts[channel.id] ?? connections.filter((entry) => entry.provider === channel.id && !entry.demo)
      .map(({ id, name }) => ({ id: channel.id === 'avito' ? id.replace(/^avito:/, '') : id, name }))
    return entries.map((entry) => ({ account: { ...entry, name: messengerAccountName(entry, entries, channel.name) }, channel }))
  })

  useLayoutEffect(() => {
    if (dialog.current.open) heading.current.focus({ preventScroll: true })
  }, [selection])

  useEffect(() => {
    const controller = new AbortController()
    const options = { signal: controller.signal, cache: 'no-store' }
    api(maxConnectionPath, options).then(({ accounts: entries }) => {
      if (controller.signal.aborted || !Array.isArray(entries)) return
      setAccounts(previous => ({ ...previous, max: entries.map(({ id, accountName }) => ({ id, name: accountName || 'MAX' })) }))
    }).catch(() => { /* The individual connection dialog reports availability. */ })
    api(avitoConnectionPath, options).then(({ connections: entries }) => {
      if (controller.signal.aborted || !Array.isArray(entries)) return
      setAccounts(previous => ({ ...previous, avito: entries.map(({ id, profileId, displayName }) => ({
        id, name: displayName || `Профиль Avito ${profileId}`,
      })) }))
    }).catch(() => { /* The individual connection dialog reports availability. */ })
    return () => controller.abort()
  }, [inboxAccounts, revision])

  const refreshAccounts = useCallback(() => {
    setRevision(value => value + 1)
    onConnectionChange?.()
  }, [onConnectionChange])

  function removeAccount() {
    const remaining = configured.filter(({ channel, account: entry }) => channel.id === provider.id && entry.id !== account.id)
      .map(({ account: entry }) => entry)
    setAccounts(previous => ({ ...previous,
      [provider.id]: previous[provider.id]?.filter(({ id }) => id !== account.id) ?? remaining,
    }))
    opener.current = trigger.current
    dialog.current.close()
  }

  useEffect(() => {
    const url = new URL(window.location.href)
    if (!url.searchParams.has('avito')) return
    url.searchParams.delete('avito')
    window.history.replaceState(window.history.state, '', url.href)
  }, [])

  function openPicker(event, channel = null, selectedAccount = null) {
    opener.current = event.currentTarget
    setSelection(channel ? { provider: channel, account: selectedAccount } : null)
    dialog.current.showModal()
    heading.current.focus({ preventScroll: true })
  }

  function closePicker() {
    setSelection(null)
    const target = opener.current?.isConnected ? opener.current : trigger.current
    target?.focus({ preventScroll: true })
  }

  return <div className={`crm-messenger-settings${configured.length || avitoOutcome ? ' has-connections' : ''}`}>
    {avitoOutcome && <p className="crm-messenger-notice" role="status">{avitoOutcome}</p>}
    <div className="crm-messenger-settings-actions">
      {configured.length > 0 && <ul className="crm-messenger-connected" aria-label="Подключённые аккаунты">
        {configured.map(({ account: entry, channel }) => <li key={`${channel.id}:${entry.id}`}>
          <button type="button" className="btn ghost crm-messenger-account" aria-haspopup="dialog"
            aria-label={`Настройки ${channel.name}: ${entry.name}`} onClick={(event) => openPicker(event, channel, entry)}>
            <img src={channel.icon} alt="" width="36" height="36" />
            <span className="crm-messenger-account-name"><strong>{entry.name}</strong><small>{channel.name}</small></span>
            <Icon name="chevRight" size={17} />
          </button>
        </li>)}
      </ul>}
      <button ref={trigger} type="button" className="btn solid crm-messenger-add" aria-haspopup="dialog" onClick={openPicker}>
        <Icon name="plus" size={20} />Добавить мессенджер
      </button>
    </div>
    <dialog ref={dialog} className="crm-messenger-dialog" aria-labelledby={titleId} onClose={closePicker}>
      <div className="crm-messenger-dialog-content">
        <header className="crm-messenger-dialog-head">
          <h2 ref={heading} id={titleId} className="crm-messenger-dialog-title" tabIndex={-1}>
            {provider && <img src={provider.icon} alt="" width="28" height="28" />}
            {provider ? account ? `Настройки аккаунта ${provider.name}` : `Подключение ${provider.name}` : 'Выберите мессенджер'}
          </h2>
          <button type="button" className="btn ghost crm-messenger-dialog-close" aria-label="Закрыть окно"
            title="Закрыть окно" onClick={() => dialog.current.close()}><Icon name="close" size={20} /></button>
        </header>
        <div className="crm-messenger-dialog-body">
          {provider ? <div className="crm-messenger-guide">
            {!account && provider.notice && <p className="crm-messenger-notice">{provider.notice}</p>}
            {provider.id === 'max' && <MaxMessengerConnection key={account?.id ?? 'new-max'} account={account}
              onConnectionChange={refreshAccounts} onDisconnected={removeAccount} />}
            {provider.id === 'avito' && <AvitoMessengerConnection key={account?.id ?? 'new-avito'} account={account}
              onConnectionChange={refreshAccounts} onDisconnected={removeAccount} />}
            {provider.steps && <ol>{provider.steps.map((step) => <li key={step}>{step}</li>)}</ol>}
            {provider.docs && <div className="crm-messenger-docs">
              {provider.docs.map(([label, url]) => <a key={url} className="btn ghost" href={url} target="_blank" rel="noopener noreferrer">
                {label}<Icon name="arrowUpRight" size={15} />
              </a>)}
            </div>}
            {!account && <button type="button" className="btn ghost crm-messenger-guide-back" onClick={() => setSelection(null)}>
              <Icon name="chevLeft" size={17} />Выбрать другой мессенджер
            </button>}
          </div> : <div className="crm-messenger-providers" role="group" aria-label="Варианты подключения">
            {providers.map((choice) => <button key={choice.id} type="button" className="btn ghost crm-messenger-provider"
              onClick={() => setSelection({ provider: choice })}>
              <img src={choice.icon} alt="" width="34" height="34" />
              <strong>{choice.name}</strong>
            </button>)}
          </div>}
        </div>
      </div>
    </dialog>
  </div>
}
