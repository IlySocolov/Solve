import { formatSavedPhone } from './orderPhone.js'
import './service-document-parties.css'

const mileageNumber = new Intl.NumberFormat('ru-RU')

function DocumentParty({ label, name, fields }) {
  const displayed = fields.filter(([, value]) => value != null && value !== '')
  return <section className="crm-document-party-section" aria-label={label}>
    <h3>{label}</h3>
    <div className="crm-document-party-data">
      {name && <strong>{name}</strong>}
      {displayed.length > 0 && <dl className="crm-document-party-fields">
        {displayed.map(([title, value]) => <div key={title}><dt>{title}</dt><dd>{value}</dd></div>)}
      </dl>}
    </div>
  </section>
}

export default function ServiceDocumentParties({ profile, order, buyer = order.clientOrganization,
  includeBank = false, includeHours = false, providerLabel = 'Автосервис' }) {
  const { name, legalForm, inn, kpp, ogrn, phone, address, opensAt, closesAt,
    bankName, bankBik, settlementAccount, correspondentAccount } = profile ?? {}
  const title = legalForm && !name?.toLocaleLowerCase('ru-RU').startsWith(`${legalForm.toLocaleLowerCase('ru-RU')} `)
    ? [legalForm, name].filter(Boolean).join(' ') : name
  const sellerFields = [
    ['ИНН', inn], ['КПП', kpp], [ogrn?.length === 15 ? 'ОГРНИП' : 'ОГРН', ogrn],
    ['Телефон', formatSavedPhone(phone)], ['Адрес', address],
    ...(includeHours && opensAt && closesAt ? [['Время работы', `${opensAt}–${closesAt}`]] : []),
    ...(includeBank ? [
      ['Банк', bankName], ['БИК', bankBik], ['Расчётный счёт', settlementAccount], ['Корр. счёт', correspondentAccount],
    ] : []),
  ]
  const companyPhone = formatSavedPhone(buyer?.phone)
  const contactPhone = formatSavedPhone(order.phone)
  const contactName = order.clientName?.trim()
  const sameName = buyer?.name?.trim().toLocaleLowerCase('ru-RU') === contactName?.toLocaleLowerCase('ru-RU')
  const customerFields = buyer ? [
    ['ИНН', buyer.inn], ['КПП', buyer.kpp], [buyer.ogrn?.length === 15 ? 'ОГРНИП' : 'ОГРН', buyer.ogrn],
    ['Адрес', buyer.address], ['Контактное лицо', sameName ? '' : contactName],
    ['Телефон организации', companyPhone], ['Телефон контактного лица', contactPhone === companyPhone ? '' : contactPhone],
  ] : [['Телефон', contactPhone]]
  const vehicleFields = [
    ['Госномер', order.plate], ['Год выпуска', order.productionYear],
    ['Пробег', order.mileage == null ? '' : `${mileageNumber.format(order.mileage)} км`], ['VIN', order.vin],
  ]
  return <div className="crm-document-party-sections">
    <DocumentParty label={providerLabel} name={title} fields={sellerFields} />
    <DocumentParty label="Заказчик" name={buyer?.name || contactName} fields={customerFields} />
    <DocumentParty label="Автомобиль" name={order.vehicle} fields={vehicleFields} />
  </div>
}
