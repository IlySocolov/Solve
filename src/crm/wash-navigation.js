function recordId(value) {
  return value && value.length <= 160 ? value : null
}

function validDay(value) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value)
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}

export function readWashNavigation(hash, resolvePage) {
  const [path, search = ''] = hash.replace(/^#\/?/, '').split('?', 2)
  const [company, requestedPage, extra] = path.split('/')
  const page = company === 'wash' && !extra ? resolvePage(requestedPage) : 'shift'
  const route = { enterprise: 'wash', page }
  if (requestedPage !== page || company !== 'wash' || extra) return route
  const query = new URLSearchParams(search)
  const returnDate = query.get('date')
  if (page === 'clients') route.clientId = recordId(query.get('client'))
  if (page === 'booking' && validDay(returnDate)) route.date = returnDate
  route.orderId = recordId(query.get('order'))
  return route
}

export function washNavigationHash({ page, clientId, orderId, date }) {
  const query = new URLSearchParams()
  if (page === 'clients' && clientId) query.set('client', clientId)
  if (page === 'booking' && date) query.set('date', date)
  if (orderId) query.set('order', orderId)
  const search = query.toString()
  return '#/wash/' + page + (search ? '?' + search : '')
}
