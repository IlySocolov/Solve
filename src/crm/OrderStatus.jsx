import { STATUS } from './data.js'

export default function OrderStatus({ status }) {
  const [label, color] = STATUS[status] ?? [status, 'neutral']
  return <span className={`crm-badge ${color}`}>{label}</span>
}
