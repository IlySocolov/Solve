import { guideAddress, workspaces } from './content-workspaces.js'

const query = new URLSearchParams(location.search)
const language = query.get('lang') === 'en' ? 'en' : 'ru'
const requestedWorkspace = query.get('guide')
const workspaceId = Object.hasOwn(workspaces, requestedWorkspace) ? requestedWorkspace : 'detailing'
const workspace = workspaces[workspaceId]
const guide = await workspace.load()
const guideTitle = 'Solve Wiki'
const copy = language === 'en' ? {
  skip: 'Skip to content', workspace: 'Choose a business guide',
  sections: 'Sections', contents: 'On this page', overview: 'Guide overview',
  search: 'Search this guide', searchButton: 'Search', searchLabel: 'Article, section, or task', placeholder: 'For example, booking or stock', clearSearch: 'Clear search',
  suggestions: 'Popular instructions', matches: (count) => `${count} ${count === 1 ? 'result' : 'results'}`,
  noMatches: 'No matches. Try another word or phrase.', close: 'Close', theme: 'Color theme',
  light: 'Light theme', dark: 'Dark theme', language: 'Guide language', allGuides: 'All Solve guides',
  quickLinks: 'Common tasks', related: 'See also', missing: 'Page not found',
  missingHelp: 'Choose a section or search for the task you want to do.',
  openImage: 'Enlarge image', fitImage: 'Fit to window', actualSize: 'Actual size',
  expand: 'Show articles', collapse: 'Hide articles', nextPath: 'then',
} : {
  skip: 'К содержанию', workspace: 'Выбрать руководство',
  sections: 'Разделы', contents: 'На этой странице', overview: 'Все разделы',
  search: 'Поиск по руководству', searchButton: 'Поиск', searchLabel: 'Статья, раздел или операция', placeholder: 'Например, запись или остатки', clearSearch: 'Очистить поиск',
  suggestions: 'Популярные инструкции', matches: (count) => `Найдено ${count}`,
  noMatches: 'Совпадений нет. Попробуйте другое слово или фразу.', close: 'Закрыть', theme: 'Цветовая тема',
  light: 'Светлая тема', dark: 'Тёмная тема', language: 'Язык руководства', allGuides: 'Все руководства Solve',
  quickLinks: 'Частые задачи', related: 'Читайте также', missing: 'Страница не найдена',
  missingHelp: 'Выберите раздел в меню или воспользуйтесь поиском.',
  openImage: 'Увеличить изображение', fitImage: 'По размеру окна', actualSize: 'Фактический размер',
  expand: 'Показать статьи', collapse: 'Свернуть статьи', nextPath: 'затем',
}

const topics = new Map(guide.topics[language].map((topic) => [topic.id, topic]))
const articles = new Map(guide.articles[language].map((article) => [article.id, article]))
const chapterParents = new Map([...articles.values()].flatMap((article) => (article.chapters ?? []).map((id) => [id, article])))
const quickLinks = workspace.quickLinks
const byId = (id) => document.getElementById(id)
const main = byId('content')
const nav = byId('article-nav')
const rail = byId('page-rail')
const menu = byId('menu-button')
const searchDialog = byId('search-dialog')
const searchInput = byId('wiki-search')
const searchResults = byId('search-results')
const searchStatus = byId('search-status')
const clearSearch = byId('clear-search')
const photoDialog = byId('photo-dialog')
const enlargedImage = byId('photo-image')
const photoStage = byId('photo-stage')
const photoSize = byId('photo-size')
const themeButtons = [...document.querySelectorAll('[data-theme-option]')]
const languageLinks = [...document.querySelectorAll('[data-language]')]
const workspaceSwitcher = byId('workspace-switcher')
const themeKey = 'solve-wiki-theme'
let expandedTopicId

const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }
const escape = (value) => String(value).replace(/[&<>"']/g, (character) => entities[character])
const format = (text) => escape(text)
  .replace(/«([^»]+)»/g, '<span class="guide-control">$1</span>')
  .replaceAll('→', `<span class="guide-inline-arrow" role="img" aria-label="${copy.nextPath}"></span>`)
const href = (id = '', section = '') => `#${id}${section ? `/${section}` : ''}`
const articleLink = (id) => `<a href="${href(id)}">${escape(articles.get(id).title)}</a>`

function setTheme(theme) {
  document.documentElement.dataset.theme = theme
  document.querySelector('meta[name="theme-color"]').content = theme === 'light' ? '#f5f1ed' : '#151616'
  byId('guide-logo').src = theme === 'light' ? '/brand/solve-logo.svg' : '/brand/solve-logo-dark.svg'
  for (const button of themeButtons) button.setAttribute('aria-pressed', String(button.dataset.themeOption === theme))
}

function setMenu(open) {
  menu.setAttribute('aria-expanded', String(open))
  byId('sidebar').classList.toggle('is-open', open)
}

function renderNav(topic, article) {
  nav.innerHTML = `
    <div class="sidebar-top"><a class="nav-main" href="#" ${!topic && !article && !location.hash.slice(1) ? 'aria-current="page"' : ''}>${copy.overview}</a></div>
    <ul class="guide-navigation">${[...topics.values()].map(({ id, title }) => {
      const open = expandedTopicId === id
      return `<li>
        <div class="guide-nav-row">
          <a class="nav-link${topic?.id === id ? ' guide-nav-active' : ''}" href="${href(id)}" ${topic?.id === id && !article ? 'aria-current="page"' : ''}>
            <span class="guide-nav-icon ${id}" aria-hidden="true"></span><span>${escape(title)}</span>
          </a>
          <button type="button" class="guide-nav-toggle" data-topic-toggle="${id}" aria-controls="nav-${id}" aria-expanded="${open}" aria-label="${escape(expandLabel(title, open))}"></button>
        </div>
        <ul id="nav-${id}" ${open ? '' : 'hidden'}>${topicArticles(id).map((child) => renderArticleNav(child, article)).join('')}</ul>
      </li>`
    }).join('')}</ul>`
}

const expandLabel = (title, open) => `${open ? copy.collapse : copy.expand} «${title}»`

function renderArticleNav(entry, active) {
  const current = entry === active
  const hasActiveChapter = entry === chapterParents.get(active?.id)
  return `<li><a class="nav-link${hasActiveChapter ? ' guide-nav-active' : ''}" href="${href(entry.id)}" ${current ? 'aria-current="page"' : ''}>${escape(entry.title)}</a>
    ${entry.chapters && (current || hasActiveChapter) ? `<ul>${entry.chapters.map((id) => renderArticleNav(articles.get(id), active)).join('')}</ul>` : ''}</li>`
}

function topicArticles(id) {
  return [...articles.values()].filter((article) => article.group === id && !chapterParents.has(article.id))
}

function indexList(items, css) {
  return `<ul class="article-index ${css}">${items.map(({ id, title, summary }) => `
    <li><a href="${href(id)}"><strong>${escape(title)}</strong><span>${escape(summary)}</span></a></li>`).join('')}</ul>`
}

function crumbs(topic, article) {
  const parent = chapterParents.get(article?.id)
  return `<nav class="crumbs" aria-label="${copy.overview}"><a href="#" lang="en">${guideTitle}</a>${article ? `<a href="${href(topic.id)}">${escape(topic.title)}</a>` : ''}${parent ? articleLink(parent.id) : ''}</nav>`
}

function renderDirectory(topic) {
  main.innerHTML = topic ? `<div class="document">
    ${crumbs(topic)}<h1>${escape(topic.title)}</h1><p class="document-lead">${escape(topic.summary)}</p>
    ${indexList(topicArticles(topic.id), 'guide-article-list')}
  </div>` : `<div class="document guide-overview">
    <h1 lang="en">${guideTitle}</h1><p class="document-lead">${escape(workspace.intro[language])}</p>
    ${indexList([...topics.values()], 'guide-directory')}
  </div>`
  rail.innerHTML = topic ? '' : `<div class="rail-section"><h2>${copy.quickLinks}</h2><ul>${quickLinks.map((id) => `<li>${articleLink(id)}</li>`).join('')}</ul></div>`
}

function renderImage({ src, alt, caption, width, height, shape }, eager) {
  return `<figure class="doc-image guide-figure${shape === 'phone' ? ' doc-image-phone' : ''}">
    <button class="guide-image" type="button" data-enlarge aria-label="${escape(`${copy.openImage} — ${alt}`)}">
      <img src="${escape(src)}" alt="${escape(alt)}" ${width && height ? `width="${width}" height="${height}"` : ''} loading="${eager ? 'eager' : 'lazy'}" decoding="async" draggable="false">
      <span class="guide-image-icon" aria-hidden="true"></span>
    </button>
    <figcaption>${escape(caption)}</figcaption>
  </figure>`
}

const sectionKey = (section, index) => section.id ?? String(index + 1)

function renderArticle(article, topic, activeSection) {
  const firstImage = article.sections.find(({ images }) => images?.length)?.images[0]
  const contents = `<ul>${article.sections.map((section, index) => `
    <li><a href="${href(article.id, sectionKey(section, index))}" ${activeSection === index ? 'aria-current="location"' : ''}>${escape(section.title)}</a></li>`).join('')}</ul>`
  main.innerHTML = `<article class="document">
    ${crumbs(topic, article)}<h1>${escape(article.title)}</h1><p class="document-lead">${escape(article.summary)}</p>
    <details class="inline-toc"><summary>${copy.contents}</summary>${contents}</details>
    ${article.chapters?.length ? `<section class="guide-chapters" aria-labelledby="chapters-heading"><h2 id="chapters-heading">${escape(article.chaptersTitle)}</h2>
      ${indexList(article.chapters.map((id) => articles.get(id)), 'guide-directory')}</section>` : ''}
    ${article.sections.map((section, index) => `
      <section class="doc-section" id="section-${sectionKey(section, index)}" tabindex="-1">
        <h2>${escape(section.title)}</h2>
        ${(section.paragraphs ?? []).map((paragraph) => `<p>${format(paragraph)}</p>`).join('')}
        ${section.steps?.length ? `<ol class="steps">${section.steps.map((step) => `<li>${format(step)}</li>`).join('')}</ol>` : ''}
        ${(section.notes ?? []).map((note) => `<p class="callout">${format(note)}</p>`).join('')}
        ${section.links?.length ? `<p class="guide-section-links">${section.links.map(({ href, title }) => `<a href="${escape(href)}" target="_blank" rel="noopener noreferrer">${escape(title)}</a>`).join('')}</p>` : ''}
        ${(section.images ?? []).map((image) => renderImage(image, image === firstImage)).join('')}
      </section>`).join('')}
    ${article.related?.length ? `<section class="related"><h2>${copy.related}</h2><ul class="guide-list">
      ${article.related.map((id) => `<li>${articleLink(id)}</li>`).join('')}
    </ul></section>` : ''}
  </article>`
  for (const image of main.querySelectorAll('.guide-image img[width]')) {
    image.closest('.guide-figure').style.setProperty('--guide-image-width', `${image.getAttribute('width')}px`)
  }
  rail.innerHTML = `<nav class="rail-section" aria-label="${copy.contents}"><h2>${copy.contents}</h2>${contents}</nav>`
}

function render(moveFocus = false) {
  let [id, section] = location.hash.slice(1).split('/')
  const alias = guide.aliases?.[id]
  if (!articles.has(id) && articles.has(alias)) {
    id = alias
    history.replaceState(null, '', href(id, section))
  }
  const redirect = articles.get(id)?.sectionRedirects?.get(section)
  if (redirect) {
    id = redirect.article
    section = redirect.section
    history.replaceState(null, '', href(id, section))
  }
  const article = articles.get(id)
  const topic = topics.get(article?.group ?? id)
  const activeSection = article?.sections.findIndex((entry, index) => sectionKey(entry, index) === section || String(index + 1) === section) ?? -1
  const pageTitle = article?.title ?? topic?.title
  document.title = pageTitle ? `${pageTitle} · ${guideTitle}` : guideTitle
  for (const link of languageLinks) {
    link.href = guideAddress(workspaceId, link.dataset.language, location.hash)
    if (link.dataset.language === language) link.setAttribute('aria-current', 'true')
    else link.removeAttribute('aria-current')
  }
  expandedTopicId = topic?.id
  const keepMenuOpen = Boolean(topic && !article && menu.getAttribute('aria-expanded') === 'true')
  renderNav(topic, article)
  setMenu(keepMenuOpen)
  if (article) renderArticle(article, topic, activeSection)
  else if (!id || topic) renderDirectory(topic)
  else {
    main.innerHTML = `<div class="document"><h1>${copy.missing}</h1><p class="document-lead">${copy.missingHelp}</p></div>`
    rail.innerHTML = ''
  }

  const target = activeSection >= 0 ? byId(`section-${sectionKey(article.sections[activeSection], activeSection)}`) : null
  if (target) target.scrollIntoView()
  else window.scrollTo(0, 0)
  if (moveFocus) {
    const activeTopicLink = keepMenuOpen ? nav.querySelector('.guide-nav-row [aria-current="page"]') : null
    const focusTarget = activeTopicLink ?? target ?? main
    focusTarget.focus({ preventScroll: true })
  }
}

const normalize = (text) => text.toLocaleLowerCase(language).replaceAll('ё', 'е')
const matchesTerm = (text, term) => text.includes(term)
  || (language === 'ru' && term.length >= 4 && text.includes(term.slice(0, Math.min(7, Math.max(3, term.length - 2)))))
const searchIndex = [...articles.values()].map((article) => {
  const topic = topics.get(article.group)
  const title = normalize(article.title)
  const sections = article.sections.map((section) => normalize([
    section.title, ...(section.paragraphs ?? []), ...(section.steps ?? []), ...(section.notes ?? []),
    ...(section.links ?? []).map(({ title }) => title),
    ...(section.images ?? []).flatMap(({ alt, caption }) => [alt, caption]),
  ].join(' ')))
  return { article, topic, title, sections, base: normalize(`${article.title} ${article.summary} ${topic.title} ${chapterParents.get(article.id)?.title ?? ''}`) }
})

function updateResults() {
  clearSearch.hidden = !searchInput.value
  const terms = normalize(searchInput.value).split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, 8)
  if (!terms.length) {
    searchStatus.classList.remove('sr-only')
    searchStatus.textContent = copy.suggestions
    searchResults.innerHTML = quickLinks.map((id) => `<li>${articleLink(id)}</li>`).join('')
    return
  }
  const matches = searchIndex.flatMap(({ article, topic, title, base, sections }) => {
    const text = `${base} ${sections.join(' ')}`
    if (!terms.every((term) => matchesTerm(text, term))) return []
    const section = sections.findIndex((value) => terms.every((term) => matchesTerm(value, term)))
    const score = terms.reduce((sum, term) => sum + (title.includes(term) ? 5 : matchesTerm(base, term) ? 3 : 1), 0)
    return [{ article, topic, section, score }]
  }).sort((left, right) => right.score - left.score)

  searchStatus.classList.toggle('sr-only', matches.length > 0)
  searchStatus.textContent = matches.length ? copy.matches(matches.length) : copy.noMatches
  searchResults.innerHTML = matches.map(({ article, topic, section }) => {
    const entry = article.sections[section]
    return `<li><a href="${href(article.id, entry ? sectionKey(entry, section) : '')}"><strong>${escape(article.title)}</strong>
      <span>${escape(topic.title)} · ${escape(entry?.title ?? article.summary)}</span></a></li>`
  }).join('')
}

function openSearch() {
  if (searchDialog.open || photoDialog.open) return
  searchInput.value = ''
  updateResults()
  searchDialog.showModal()
  searchInput.focus()
}

function setPhotoSize(actualSize) {
  photoStage.classList.toggle('is-zoomed', actualSize)
  photoSize.textContent = actualSize ? copy.fitImage : copy.actualSize
  photoSize.setAttribute('aria-pressed', String(actualSize))
}

function openPhoto(button) {
  if (!button.isConnected || photoDialog.open) return
  const image = button.querySelector('img')
  enlargedImage.src = image.currentSrc || image.src
  enlargedImage.alt = image.alt
  byId('photo-caption').textContent = button.nextElementSibling.textContent
  setPhotoSize(false)
  photoDialog.showModal()
  photoStage.scrollTo(0, 0)
}

document.documentElement.lang = language
document.title = `${guideTitle} · ${workspace.name[language]}`
document.querySelector('meta[name="description"]').content = workspace.description[language]
for (const link of document.querySelectorAll('[data-wiki-home]')) {
  link.href = language === 'en' ? './index.html?lang=en' : './index.html'
}
for (const element of document.querySelectorAll('[data-copy]')) element.textContent = copy[element.dataset.copy]
for (const element of document.querySelectorAll('[data-label]')) element.setAttribute('aria-label', copy[element.dataset.label])
byId('current-workspace').textContent = workspace.name[language]
for (const link of workspaceSwitcher.querySelectorAll('[data-workspace]')) {
  const id = link.dataset.workspace
  link.textContent = workspaces[id].name[language]
  link.href = guideAddress(id, language)
  if (id === workspaceId) link.setAttribute('aria-current', 'page')
}
document.addEventListener('pointerdown', (event) => {
  if (workspaceSwitcher.open && !workspaceSwitcher.contains(event.target)) workspaceSwitcher.open = false
})
workspaceSwitcher.addEventListener('keydown', (event) => {
  if (event.key !== 'Escape' || !workspaceSwitcher.open) return
  event.preventDefault()
  workspaceSwitcher.open = false
  workspaceSwitcher.querySelector('summary').focus()
})
searchInput.placeholder = copy.placeholder
let theme = 'dark'
try { if (localStorage.getItem(themeKey) === 'light') theme = 'light' } catch { /* Storage can be disabled. */ }
setTheme(theme)
for (const button of themeButtons) button.addEventListener('click', () => {
  setTheme(button.dataset.themeOption)
  try { localStorage.setItem(themeKey, button.dataset.themeOption) } catch { /* The theme still applies to the page. */ }
})

menu.addEventListener('click', () => setMenu(menu.getAttribute('aria-expanded') === 'false'))
nav.addEventListener('click', (event) => {
  const button = event.target.closest('[data-topic-toggle]')
  if (!button) return
  const id = button.dataset.topicToggle
  expandedTopicId = expandedTopicId === id ? undefined : id
  for (const toggle of nav.querySelectorAll('[data-topic-toggle]')) {
    const topicId = toggle.dataset.topicToggle
    const open = expandedTopicId === topicId
    toggle.setAttribute('aria-expanded', String(open))
    toggle.setAttribute('aria-label', expandLabel(topics.get(topicId).title, open))
    byId(`nav-${topicId}`).hidden = !open
  }
})
byId('open-search').addEventListener('click', openSearch)
byId('close-search').addEventListener('click', () => searchDialog.close())
searchInput.addEventListener('input', updateResults)
clearSearch.addEventListener('click', () => {
  searchInput.value = ''
  updateResults()
  searchInput.focus()
})
searchDialog.addEventListener('click', (event) => {
  if (event.target === searchDialog || event.target.closest('.search-results a')) searchDialog.close()
})
searchDialog.addEventListener('keydown', (event) => {
  const links = [...searchResults.querySelectorAll('a')]
  const current = links.indexOf(document.activeElement)
  if (event.key === 'Enter' && document.activeElement === searchInput && links.length) {
    event.preventDefault()
    links[0].click()
  }
  if (!['ArrowDown', 'ArrowUp'].includes(event.key) || !links.length) return
  event.preventDefault()
  const next = event.key === 'ArrowDown' ? Math.min(current + 1, links.length - 1) : current - 1
  const nextLink = links[next] ?? searchInput
  nextLink.focus()
})

photoSize.addEventListener('click', () => setPhotoSize(!photoStage.classList.contains('is-zoomed')))
photoDialog.addEventListener('click', (event) => { if (event.target === photoDialog) photoDialog.close() })
main.addEventListener('contextmenu', (event) => { if (event.target.closest('[data-enlarge]')) event.preventDefault() })

let press
function cancelPress() {
  clearTimeout(press?.timer)
  press = undefined
}
main.addEventListener('pointerdown', (event) => {
  const button = event.target.closest('[data-enlarge]')
  if (!button || event.button !== 0 || !event.isPrimary) return
  cancelPress()
  press = { x: event.clientX, y: event.clientY, timer: setTimeout(() => openPhoto(button), 450) }
})
document.addEventListener('pointermove', (event) => {
  if (press && Math.hypot(event.clientX - press.x, event.clientY - press.y) > 10) cancelPress()
})
document.addEventListener('pointerup', cancelPress)
document.addEventListener('pointercancel', cancelPress)

document.addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'k') {
    event.preventDefault()
    openSearch()
  }
})
document.addEventListener('click', (event) => {
  const button = event.target.closest('[data-enlarge]')
  if (button) openPhoto(button)
  if (event.target.closest('.skip')) {
    event.preventDefault()
    main.focus()
  }
  const link = event.target.closest('a[href^="#"]')
  if (link && !event.defaultPrevented && link.getAttribute('href') === (location.hash || '#')) {
    event.preventDefault()
    render(true)
  }
})
window.addEventListener('hashchange', () => render(true))
render()
