import ServiceSearch from './ServiceSearch.jsx'
import { buildWashSearchIndex } from './washGlobalSearch.js'

const indexesBySnapshot = new WeakMap()

function buildIndex(state, pages, canOpenPage) {
  if (!state) return buildWashSearchIndex(state, pages, canOpenPage)
  const cached = indexesBySnapshot.get(state)
  if (cached?.pages === pages && cached?.canOpenPage === canOpenPage) return cached.index
  const index = buildWashSearchIndex(state, pages, canOpenPage)
  indexesBySnapshot.set(state, { pages, canOpenPage, index })
  return index
}

export default function WashGlobalSearch(props) {
  return <ServiceSearch {...props} buildIndex={buildIndex} deferRecords clearable closeAtStart
    placeholder="Госномер, телефон, клиент, заказ или товар"
    emptyMessage="Найдите клиента, автомобиль, заказ, продажу, запись, услугу или раздел." />
}
