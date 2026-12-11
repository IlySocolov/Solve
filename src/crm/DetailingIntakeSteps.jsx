import Icon from '../components/Icon.jsx'
import './detailing-steps.css'

export default function DetailingIntakeSteps({ stages, step, heading, headingRef, busy, onStep, feedback, actions, children }) {
  return <section className="crm-panel detail-step-card" aria-labelledby="detail-step-title">
    <nav className="crm-order-tabs detail-steps" aria-label="Шаги приёмки">
      {stages.map(({ id, title, icon }, index) => <button key={title} type="button" className="btn ghost"
        data-intake-step={id} aria-current={index === step ? 'step' : undefined}
        disabled={busy} onClick={() => onStep(index)}>
        <Icon name={icon} size={17} /><span className="detail-step-label">{title}</span>
      </button>)}
    </nav>
    <div key={step} className="crm-order-scroll detail-step-scroll" role="region" aria-labelledby="detail-step-title" tabIndex={0}>
      <header className="crm-panel-heading detail-step-head">
        <h2 id="detail-step-title" ref={headingRef} tabIndex={-1}>{heading}</h2>
      </header>
      <div className="detail-step-body">{children}</div>
    </div>
    <div className="detail-compact-actions">
      {feedback}
      {actions}
    </div>
  </section>
}
