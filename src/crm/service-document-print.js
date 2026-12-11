function fitSinglePage(page, allowPagination) {
  const content = page.querySelector('.crm-service-intake-content')
  const limit = page.getBoundingClientRect().height
  const fits = (scale) => {
    content.style.setProperty('--intake-print-scale', scale)
    return content.getBoundingClientRect().height <= limit
  }
  if (fits(1)) return true

  let low = allowPagination ? 0.82 : 0.001
  if (allowPagination && !fits(low)) {
    content.style.removeProperty('--intake-print-scale')
    return false
  }
  let high = 1
  for (let attempt = 0; attempt < 12; attempt++) {
    const middle = (low + high) / 2
    if (fits(middle)) low = middle
    else high = middle
  }
  fits(low)
  return true
}

export function prepareServiceDocumentPrint(area, { title, allowPagination = false, onFinish }) {
  const previousTitle = document.title
  let active = true
  window.addEventListener('afterprint', onFinish, { once: true })
  document.title = title
  const images = [...area.querySelectorAll('img')]
  Promise.allSettled([document.fonts?.ready, ...images.map((img) => img.decode?.())]).then(() => {
    if (!active) return
    if (!fitSinglePage(area.querySelector('.crm-service-intake-page'), allowPagination)) {
      area.setAttribute('data-paginated', '')
    }
    window.print()
  })

  return () => {
    active = false
    window.removeEventListener('afterprint', onFinish)
    document.title = previousTitle
  }
}
