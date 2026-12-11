import pdfMake from 'pdfmake'
import { getWashFinanceReportContent } from './wash-finance-report-content.js'

const ink = '#17191C'
const muted = '#515963'
const rule = '#D2D6DB'
const totalFill = '#FFF8F1'
const totalRule = '#E8CDB9'
const horizontalMargin = 36
const contentWidth = 595.28 - 2 * horizontalMargin
const title = 'Финансовый отчёт'

const assetUrl = (path) => new URL(path, window.location.origin).href

function pdfText(value) {
  return value.replaceAll('\u202f', '\u00a0')
}

function amountFontSize(value, width, preferredSize) {
  const visible = value.replaceAll('\u00a0', '').length
  const spaces = value.length - visible
  // Upper-bound Jura number and space advances so monetary values stay on one line.
  return Math.min(preferredSize, width / (visible * 0.69 + spaces * 0.32))
}

function horizontalLine() {
  return { canvas: [{ type: 'line', x1: 0, y1: 0, x2: contentWidth, y2: 0, lineWidth: 0.7, lineColor: rule }] }
}

function reportHeader(logo, period) {
  return {
    stack: [
      {
        columns: [
          { svg: logo, width: 114, margin: [0, 3, 0, 0] },
          {
            alignment: 'right',
            stack: [
              { text: title, fontSize: 20, bold: true },
              { text: period, color: muted, margin: [0, 4, 0, 0] },
            ],
          },
        ],
        margin: [0, 0, 0, 10],
      },
      horizontalLine(),
    ],
  }
}

function reportMetrics(metrics) {
  const gap = 6
  const rows = [metrics.slice(0, 3), metrics.slice(3)].filter(({ length }) => length > 0)

  return {
    margin: [0, 12, 0, 14],
    stack: rows.map((row, rowIndex) => {
      const width = (contentWidth - gap * (row.length - 1)) / row.length
      return {
        columnGap: gap,
        margin: [0, rowIndex ? gap : 0, 0, 0],
        columns: row.map((metric) => {
          const last = metric === metrics.at(-1)
          const amount = pdfText(metric.value)
          return {
            width,
            stack: [
              {
                relativePosition: { x: 0, y: 0 },
                canvas: [{
                  type: 'rect', x: 0, y: 0, w: width, h: 48, r: 5, lineWidth: 0.7,
                  lineColor: last ? totalRule : rule, color: last ? totalFill : '#FFFFFF',
                }],
              },
              { text: metric.label, margin: [8, 8, 8, 3], color: muted, fontSize: 10 },
              {
                text: amount, margin: [8, 0, 8, 10], bold: true, noWrap: true,
                fontSize: amountFontSize(amount, width - 18, 15),
              },
            ],
          }
        }),
      }
    }),
  }
}

function tableRow(row, columns) {
  return row.map(({ text, detail }, index) => {
    const { numeric, pdfWidth } = columns[index]
    const value = pdfText(text)
    const cell = {
      text: value,
      alignment: numeric ? 'right' : 'left',
      noWrap: numeric,
      wordBreak: /\S{22}/.test(text) ? 'break-all' : 'normal',
      fontSize: numeric ? amountFontSize(value, pdfWidth, 10) : 10,
    }
    return detail
      ? { stack: [cell, { text: pdfText(detail), fontSize: 8.5, color: muted, wordBreak: 'break-all' }] }
      : cell
  })
}

function spanningRow(text, span, options = {}) {
  return [{ text, colSpan: span, ...options }, ...Array.from({ length: span - 1 }, () => ({}))]
}

function reportTable(section) {
  const { columns, rows, empty, total } = section
  const headers = columns.map(({ label, numeric }) => ({
    text: label, color: muted, bold: true, alignment: numeric ? 'right' : 'left',
  }))
  const body = [headers, ...rows.map((row) => tableRow(row, columns))]
  if (!rows.length) body.push(spanningRow(empty, columns.length, { color: muted }))
  if (total) {
    const amount = pdfText(total.amount)
    body.push([
      ...spanningRow(total.label, columns.length - 1, { bold: true, fillColor: totalFill }),
      {
        text: amount, bold: true, alignment: 'right', fillColor: totalFill,
        noWrap: true, fontSize: amountFontSize(amount, columns.at(-1).pdfWidth, 10),
      },
    ])
  }
  return {
    table: {
      headerRows: 1, keepWithHeaderRows: 1, dontBreakRows: true,
      widths: columns.map(({ pdfWidth }) => pdfWidth),
      body,
    },
    layout: {
      vLineWidth: () => 0,
      hLineWidth: (index) => index ? 0.6 : 0,
      hLineColor: () => rule,
      paddingLeft: () => 6,
      paddingRight: () => 6,
      paddingTop: () => 5,
      paddingBottom: () => 5,
    },
  }
}

function pdfDocument(content, logo) {
  return {
    info: { title, subject: content.period, creator: 'SOLVE' },
    pageSize: 'A4',
    pageMargins: [horizontalMargin, 36, horizontalMargin, 38],
    defaultStyle: { font: 'Jura', fontSize: 10, lineHeight: 1.12, color: ink },
    header: (page) => page === 1 ? null : {
      text: title + ' · ' + content.period, fontSize: 8.5, color: muted,
      alignment: 'right', margin: [horizontalMargin, 15, horizontalMargin, 0],
    },
    footer: (page, count) => ({
      stack: [
        horizontalLine(),
        {
          columns: [
            { text: 'SOLVE', bold: true },
            { text: page + ' / ' + count, alignment: 'right' },
          ],
          fontSize: 8, color: muted, margin: [0, 6, 0, 0],
        },
      ],
      margin: [horizontalMargin, 0, horizontalMargin, 0],
    }),
    content: [
      reportHeader(logo, content.period),
      reportMetrics(content.metrics),
      ...content.sections.map((section, index) => ({
        margin: [0, index ? 15 : 0, 0, 0],
        unbreakable: index === content.sections.length - 1,
        stack: [
          { text: section.title, bold: true, fontSize: 13, headlineLevel: 1, margin: [0, 0, 0, 4] },
          reportTable(section),
        ],
      })),
    ],
    pageBreakBefore: (current, { getFollowingNodesOnPage }) =>
      current.headlineLevel === 1 && getFollowingNodesOnPage().length === 0,
  }
}

export async function downloadWashFinancePdf(model) {
  const content = getWashFinanceReportContent(model)
  const logo = await fetch(assetUrl('/brand/solve-logo.svg'))
  if (!logo.ok) throw new Error('Не удалось загрузить логотип отчёта.')
  pdfMake.addFonts({
    Jura: {
      normal: assetUrl('/fonts/jura-report-medium.ttf'),
      bold: assetUrl('/fonts/jura-report-bold.ttf'),
    },
  })
  pdfMake.setUrlResourceCaching(true)
  const blob = await pdfMake.createPdf(pdfDocument(content, await logo.text())).getBlob()
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = content.filename + '.pdf'
  document.body.append(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 15_000)
}
