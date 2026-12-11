import './crm-loading.css'

export default function CrmLoading({ mode = 'block', label = 'Загрузка', showLabel = false }) {
  const Surface = mode === 'inline' ? 'span' : 'div'
  return (
    <Surface className="crm-loading" data-mode={mode} data-show-label={showLabel || undefined} role="status">
      <img src="/brand/solve-icon.svg" alt="" width={53} height={53} className="crm-loading-gear" />
      <span className="crm-loading-description">{label}</span>
    </Surface>
  )
}
