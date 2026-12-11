import { guideAddress, workspaces } from './content-workspaces.js'

if (new URLSearchParams(location.search).get('lang') === 'en') {
  document.documentElement.lang = 'en'
  document.title = 'Solve Wiki · Guides'
  document.querySelector('meta[name="description"]').content = 'Solve guides for detailing, auto service, and car washes.'
  document.getElementById('guide-title').textContent = 'Guides'
  document.querySelector('[data-wiki-home]').href = './index.html?lang=en'
  for (const card of document.querySelectorAll('[data-workspace]')) {
    const workspace = card.dataset.workspace
    card.href = guideAddress(workspace, 'en')
    card.querySelector('.wiki-home-label').textContent = workspaces[workspace].name.en
  }
}
