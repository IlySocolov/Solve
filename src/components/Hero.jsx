import { Fragment } from 'react'
import Icon from './Icon'
import { CountUp } from './ui'
import { moneyCents } from '../lib/format'

/** Eyebrow, a title that arrives word by word, the action pills and an optional card on the right. */
export default function Hero({ eyebrow, title, subtitle, actions, aside }) {
  const words = title.split(' ')
  return (
    <section className="hero">
      <div className="hero-copy">
        <p className="hero-eyebrow rv" style={{ '--i': 0 }}>
          {eyebrow}
        </p>
        <h1 aria-label={title}>
          {words.map((w, i) => (
            <Fragment key={`${w}-${i}`}>
              <span className="word" style={{ '--i': i }} aria-hidden="true">
                {w}
              </span>
              {i < words.length - 1 ? ' ' : null}
            </Fragment>
          ))}
        </h1>
        {subtitle && <p className="hero-sub">{subtitle}</p>}
        {actions ? <div className="hero-actions">{actions}</div> : null}
      </div>
      {aside}
    </section>
  )
}

/** The stacked glass card — the reference's VISA card, holding the page's headline number. */
export function StackCard({ tag, mark, value, format = moneyCents, delta, deltaLabel = 'this month', foot, progress, lead = 0 }) {
  return (
    <aside className="stack" aria-label={`${mark}: ${tag}`}>
      <span className="stack-layer l3" aria-hidden="true" />
      <span className="stack-layer l2" aria-hidden="true" />
      <div className="stack-card">
        <div className="stack-top">
          <span className="stack-tag">
            <i className="live" />
            {tag}
          </span>
          <b className="stack-mark">{mark}</b>
        </div>
        <strong className="stack-value">
          <CountUp value={value} format={format} dimFraction delay={lead} duration={1800} />
        </strong>
        <span className="stack-delta">
          <Icon name={delta >= 0 ? 'arrowUpRight' : 'arrowDownRight'} size={14} stroke={2.1} />
          {Math.abs(delta).toFixed(2)}% {deltaLabel}
        </span>
        {progress != null ? (
          <div className="stack-progress" role="progressbar" aria-valuenow={Math.round(progress * 100)} aria-valuemin={0} aria-valuemax={100}>
            <i style={{ '--p': Math.min(1, progress) }} />
          </div>
        ) : null}
        {foot ? <p className="stack-foot">{foot}</p> : null}
      </div>
    </aside>
  )
}
