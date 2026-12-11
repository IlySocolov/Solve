import { useId, useLayoutEffect, useRef } from 'react'
import Icon from '../components/Icon.jsx'
import { formatStoredPhone } from './phone-format.js'
import './service-telephony.css'

const callStatuses = {
  dialing: 'Соединяем',
  ringing: 'Дозвон',
  connected: 'Разговор',
  failed: 'Звонок не состоялся',
  ended: 'Звонок завершён',
}

export default function ServiceBrowserCall({ call, onEnd, onDismiss, onBook }) {
  const popup = useRef(null)
  const title = useId()
  const finished = call.status === 'failed' || call.status === 'ended'

  useLayoutEffect(() => {
    const element = popup.current
    element.showPopover?.()
    return () => {
      if (element.hidePopover && element.matches(':popover-open')) element.hidePopover()
    }
  }, [])

  return <aside ref={popup} popover="manual" className="crm-telephony-popup crm-telephony-browser-call" aria-labelledby={title}>
    <header className="crm-telephony-popup-head">
      <span className="crm-telephony-popup-icon"><Icon name="phone" size={20} /></span>
      <div>
        <h2 id={title}>Исходящий звонок</h2>
        <strong className="crm-telephony-phone">{formatStoredPhone(call.phone)}</strong>
        <p className="crm-telephony-caption" role="status">{call.error || callStatuses[call.status]}</p>
      </div>
      {finished
        ? <button type="button" className="crm-telephony-popup-close" aria-label="Закрыть звонок" onClick={onDismiss}>
          <Icon name="close" size={19} />
        </button>
        : <button type="button" className="btn crm-telephony-decline" aria-label="Завершить звонок" title="Завершить звонок" onClick={onEnd}>
          <Icon name="phone" size={19} />
        </button>}
    </header>
    {call.status === 'ended' && <div className="crm-telephony-actions">
      <button type="button" className="btn solid" onClick={() => onBook({ phone: call.phone })}>
        <Icon name="calendar" size={17} />Выбрать время в графике
      </button>
    </div>}
    {call.status === 'failed' && <div className="crm-telephony-actions">
      <a className="btn ghost" href={`tel:${call.phone}`}><Icon name="phone" size={17} />Позвонить через устройство</a>
    </div>}
  </aside>
}
