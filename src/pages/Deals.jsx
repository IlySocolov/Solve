import { useState } from 'react'
import Icon from '../components/Icon'
import Hero, { StackCard } from '../components/Hero'
import { Avatar, CompanyLogo } from '../components/ui'
import { OPEN_STAGES, STAGES } from '../data/seed'
import { compact, sum } from '../lib/format'
import { useApp } from '../lib/store'

/** Kanban pipeline: drag a card to another column, or use the arrows on it (keyboard and touch). */
export default function Deals() {
  const { deals, owner, moveDeal, openModal, intro } = useApp()
  const [lead] = useState(() => (intro ? 1150 : 320))
  const [dragId, setDragId] = useState(null)
  const [over, setOver] = useState(null)
  const [landed, setLanded] = useState(null)

  const order = STAGES.map((s) => s.id)
  const move = (id, stage) => {
    moveDeal(id, stage)
    setLanded(id)
  }

  const open = deals.filter((d) => OPEN_STAGES.includes(d.stage))
  const won = deals.filter((d) => d.stage === 'Won')

  return (
    <>
      <Hero
        eyebrow="Drag deals between stages to keep the forecast honest"
        title="Deal Pipeline"
        actions={
          <button type="button" className="btn white xl rv" style={{ '--i': 2 }} onClick={() => openModal('deal')}>
            <Icon name="briefcase" size={19} />
            Add Deal
          </button>
        }
        aside={
          <StackCard
            tag="Closed won · Q4"
            mark="REVENUE"
            value={sum(won)}
            delta={9.84}
            foot={`${won.length} won · ${open.length} open worth ${compact(sum(open))}`}
            progress={sum(won) / 520000}
            lead={lead - 250}
          />
        }
      />

      <div className="board">
        {STAGES.map((s, c) => {
          const list = deals.filter((d) => d.stage === s.id).sort((a, b) => b.updated - a.updated)
          return (
            <section
              key={s.id}
              className={`card col ${s.tone} ${over === s.id ? 'over' : ''}`}
              style={{ '--d': `${c * 70}ms` }}
              aria-label={`${s.id}, ${list.length} deals`}
              onDragOver={(e) => {
                e.preventDefault()
                e.dataTransfer.dropEffect = 'move'
                if (over !== s.id) setOver(s.id)
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget)) setOver(null)
              }}
              onDrop={(e) => {
                e.preventDefault()
                const id = e.dataTransfer.getData('text/plain')
                setOver(null)
                if (id) move(id, s.id)
              }}
            >
              <header className="col-head rv" style={{ '--i': 0 }}>
                <i className="dot" />
                <h3>{s.id}</h3>
                <em>{list.length}</em>
                <span>{compact(sum(list))}</span>
              </header>
              <div className="col-body">
                {list.map((d, r) => {
                  const o = owner(d.owner)
                  const i = order.indexOf(d.stage)
                  return (
                    <article
                      key={d.id}
                      className={`deal-card ${dragId === d.id ? 'dragging' : ''} ${landed === d.id ? 'landed' : ''}`}
                      style={{ '--r': r }}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData('text/plain', d.id)
                        e.dataTransfer.effectAllowed = 'move'
                        setDragId(d.id)
                      }}
                      onDragEnd={() => {
                        setDragId(null)
                        setOver(null)
                      }}
                      onAnimationEnd={(e) => e.animationName === 'landPop' && setLanded(null)}
                    >
                      <div className="dc-top">
                        <CompanyLogo name={d.company} size={34} />
                        <span className="dc-co">{d.company}</span>
                        <Icon name="grip" size={16} className="dc-grip" />
                      </div>
                      <b className="dc-title">{d.title}</b>
                      <strong className="dc-value">${d.value.toLocaleString('en-US')}</strong>
                      <div className="dc-prob" aria-hidden="true">
                        <i style={{ '--p': STAGES[i].prob }} />
                      </div>
                      <div className="dc-foot">
                        <Avatar initials={o.initials} hue={o.hue} size={24} title={o.name} />
                        <span>
                          <Icon name="calendar" size={13} />
                          {d.close}
                        </span>
                        <div className="dc-move">
                          <button type="button" disabled={i === 0} onClick={() => move(d.id, order[i - 1])} aria-label={`Move ${d.title} to ${order[i - 1] ?? ''}`}>
                            <Icon name="chevLeft" size={15} stroke={2} />
                          </button>
                          <button
                            type="button"
                            disabled={i === order.length - 1}
                            onClick={() => move(d.id, order[i + 1])}
                            aria-label={`Move ${d.title} to ${order[i + 1] ?? ''}`}
                          >
                            <Icon name="chevRight" size={15} stroke={2} />
                          </button>
                        </div>
                      </div>
                    </article>
                  )
                })}
                {!list.length ? <div className="col-empty">Drop a deal here</div> : null}
              </div>
            </section>
          )
        })}
      </div>
    </>
  )
}
