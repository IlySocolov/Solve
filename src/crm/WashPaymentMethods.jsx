import { METHOD } from './data.js'
import { checkoutMethodEnabled } from './demo-payment-labels.js'

export default function WashPaymentMethods({ value, onChange, disabled, demoPayment, sbpEnabled, cardEnabled }) {
  return <div className="wash-payment-methods" role="group" aria-label="Способ оплаты">
    {Object.entries(METHOD).filter(([method]) => checkoutMethodEnabled(method, demoPayment, sbpEnabled, cardEnabled)).map(([method, name]) => <button type="button" key={method} className="btn ghost"
      disabled={disabled} aria-pressed={value === method} onClick={() => onChange(method)}>
      {method === 'sbp' ? 'СБП / QR-код' : name}
    </button>)}
  </div>
}
