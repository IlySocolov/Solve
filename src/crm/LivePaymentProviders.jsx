import DynamicSbpSettings from './DynamicSbpSettings.jsx'
import ServiceSbpSettings from './ServiceSbpSettings.jsx'
import TerminalCheckoutSettings from './TerminalCheckoutSettings.jsx'

const providers = {
  fiscal_receipts: {
    title: 'Подключение терминала и кассы',
    docs: [{
      title: 'Торговый эквайринг',
      links: [
        ['Сбер UPOS', 'https://developers.sber.ru/docs/ru/upos/documents'],
        ['Альфа-Банк', 'https://alfabank.ru/sme/payservice/acquiring/'],
        ['Т-Банк', 'https://www.tbank.ru/business/payments/acquiring/'],
        ['ВТБ', 'https://www.vtb.ru/malyj-biznes/acquiring/'],
      ],
    }, {
      title: 'Кассы на точке',
      links: [
        ['АТОЛ ДККТ 10', 'https://integration.atol.ru/'],
        ['ШТРИХ-М', 'https://ftp.shtrih-m.ru/support/'],
        ['Дримкас / Viki Print', 'https://help.dreamkas.ru/kb/f-a-q/kassovaya-programma-ne-vidit-viki-print/'],
        ['Эвотор', 'https://developer.evotor.ru/integration-library/overview-summary.html'],
      ],
    }, {
      title: 'Облачная фискализация',
      links: [
        ['АТОЛ Онлайн', 'https://atol.online/upload/files/API_atol_online_v5.pdf'],
        ['Эвотор Цифровая касса', 'https://docs.evotor.cloud/docs/api/'],
        ['CloudKassir', 'https://developers.cloudkassir.ru/'],
        ['Orange Data', 'https://orangedata.ru/support/integratsiya/pryamoe-podklyuchenie'],
      ],
    }],
  },
  sbp: {
    title: 'Подключение СБП',
    docs: [{
      title: 'Статические и динамические QR-коды',
      links: [
        ['НСПК', 'https://sbp.nspk.ru/api/'],
        ['Сбер', 'https://developers.sber.ru/docs/ru/sber-api/scenarios/transfers/qr-payment/opisanie-servisov'],
        ['Альфа-Банк', 'https://alfabank.ru/sme/payservice/sbp/docs/dynamic/'],
        ['Т-Банк', 'https://developer.tbank.ru/eacq/api/sbp'],
        ['ВТБ', 'https://test-pay.vtb.ru/api-developer-docs/'],
        ['Точка', 'https://developers.tochka.com/docs/tochka-api/opisanie-metodov/sbp-sistema-bystryh-platezhej'],
        ['ЮKassa', 'https://yookassa.ru/developers/payment-acceptance/integration-scenarios/manual-integration/other/sbp'],
      ],
    }],
  },
}

export default function LivePaymentProviders({ pluginKey, enterprise, onNavigate, plugin, onChanged }) {
  const provider = providers[pluginKey]
  const washSbp = pluginKey === 'sbp' && enterprise === 'wash'

  return <section className="crm-panel branch-plugin-panel">
    <h2>{provider.title}</h2>
    {pluginKey === 'fiscal_receipts' && <>
      <TerminalCheckoutSettings />
      <details>
        <summary>Точка Банк</summary>
        <p>Для оплаты в филиале подключите торговый эквайринг. Для передачи суммы из Solve нужен совместимый адаптер терминала и кассы на рабочем месте.</p>
        <div className="branch-plugin-actions">
          <a className="btn ghost" href="https://tochka.com/acquiring/sale/" target="_blank" rel="noreferrer">Подключить торговый эквайринг</a>
          <a className="btn ghost" href="https://tochka.com/questions/kak-integrirovat-terminal-tochka-banka-s-kassovoy-programmoy-na-kompyutere-s-windows/"
            target="_blank" rel="noreferrer">Настроить терминал на Windows</a>
        </div>
        <p>Для оплаты по ссылке с электронным чеком подключите интернет-эквайринг и выберите сервис фискализации в банке.</p>
        <div className="branch-plugin-actions">
          <a className="btn ghost" href="https://developers.tochka.com/docs/tochka-api/internet-acquiring-integration"
            target="_blank" rel="noreferrer">Подключить интернет-эквайринг</a>
        </div>
      </details>
      <details>
        <summary>Оплата без подключения рабочего места</summary>
        <p>Примите оплату на терминале банка и внесите подтверждённую сумму в заказ. Чеки оформляйте через кассу. Возврат на карту проводите по процедуре банка.</p>
      </details>
    </>}
    {pluginKey === 'sbp' && <DynamicSbpSettings connection={plugin.dynamicCheckout} onChanged={onChanged} />}
    {pluginKey === 'sbp' && <details open={!plugin.dynamicCheckout?.ready}>
      <summary>Постоянный QR-код</summary>
      {washSbp ? <>
        <p>Загрузите QR-код торговой точки в способах оплаты. При использовании постоянного кода сотрудник сверяет поступление в банке.</p>
        {plugin.staticQr && <p>Постоянный QR-код загружен.</p>}
        {onNavigate && <div className="branch-plugin-actions">
          <button type="button" className="btn ghost" onClick={() => onNavigate('settings-payment')}>Открыть способы оплаты</button>
        </div>}
      </> : <ServiceSbpSettings plugin={plugin} onChanged={onChanged} />}
    </details>}
    <details>
      <summary>Документация поставщиков</summary>
      {provider.docs.map(({ title, links }) => <div key={title}>
        <strong>{title}</strong>
        <ul>
          {links.map(([label, url]) => <li key={url}>
            <a href={url} target="_blank" rel="noreferrer">{label}</a>
          </li>)}
        </ul>
      </div>)}
    </details>
  </section>
}
