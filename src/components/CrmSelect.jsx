import './crm-select.css'

export default function CrmSelect({ children, multiple, size, ...props }) {
  const singleRow = !multiple && (size == null || Number(size) <= 1)

  return (
    <select {...props} multiple={multiple} size={size}>
      {singleRow && <button className="crm-select-value" type="button"><selectedcontent /></button>}
      {children}
    </select>
  )
}
