const liveUrl = { key: 'liveUrl', label: 'Ссылка на прямой эфир', type: 'url', required: true, maxLength: 2048 };
const archiveUrl = { key: 'archiveUrl', label: 'Ссылка на архив (необязательно)', type: 'url', maxLength: 2048 };
const cameraUrl = { key: 'cameraUrl', label: 'Ссылка на страницу камеры', type: 'url', required: true, maxLength: 2048 };
const serverUrl = { key: 'serverUrl', label: 'Адрес веб-клиента', type: 'url', required: true, maxLength: 2048 };
const archiveOnPage = { key: 'archiveOnPage', label: 'Архив доступен на этой же странице', type: 'checkbox' };
const webSchemes = ['http:', 'https:'];
const streamSchemes = ['rtsp:', 'rtsps:'];
const rtspUrl = { ...liveUrl, label: 'Адрес RTSP или RTSPS', schemes: streamSchemes, placeholder: 'rtsp://192.0.2.10:554/stream' };
const streams = [
  { value: 'main', label: 'Основной' }, { value: 'sub', label: 'Дополнительный' },
];

const recorderFields = (options) => [
  { key: 'host', label: 'IP-адрес или имя устройства', type: 'text', required: true, maxLength: 253, placeholder: '192.0.2.10' },
  { key: 'port', label: 'Порт RTSP', type: 'number', min: 1, max: 65535, defaultValue: '554' },
  { key: 'channel', label: 'Канал регистратора', type: 'number', required: true, min: 1, defaultValue: '1' },
  { key: 'stream', label: 'Видеопоток', type: 'select', defaultValue: 'main', options },
  archiveUrl,
];

const hikRtsp = { label: 'RTSP Hikvision', url: 'https://supportusa.hikvision.com/support/solutions/articles/17000129064-how-do-i-get-my-rtsp-stream-' };
const hikCloud = { label: 'Hik-Connect Team OpenAPI', url: 'https://tpp.hikvision.com/products/HC-Integration' };
const imouNetwork = { label: 'Поддержка ONVIF и RTSP у Imou', url: 'https://open.imoulife.com/book/04-capabilities/network/service.html' };
const imouCloud = { label: 'Разрешение доступа через Imou Life', url: 'https://open.imoulife.com/book/02-concepts/04.oauth-authorization.html' };
const dahuaRtsp = { label: 'RTSP Dahua', url: 'https://dahuawiki.com/Remote_Access/RTSP_via_VLC' };
const dmss = { label: 'Инструкция DMSS', url: 'https://www.dahuasecurity.com/products/software/dolynk-cloud/doylnk-product/dmss' };
const dahuaCloud = { label: 'Dahua DoLynk Developer', url: 'https://www.dahuasecurity.com/my/products/software/dolynk-cloud/doylnk-product/eco' };
const dahuaDss = { label: 'Интеграция с Dahua DSS', url: 'https://www.dahuatech.com/products/software/on-premise-software/ecosystem/integration-with-dss' };
const ezvizNetwork = { label: 'Сетевые протоколы EZVIZ', url: 'https://mfs.ezvizlife.com/20250513/Network%20Open%20Port%20List%20and%20Usage%20Specification.pdf?ver=83297#page=1' };
const ezvizCloud = { label: 'EZVIZ Open Platform и SDK', url: 'https://support.ezviz.com/faq/428' };
const trassirWeb = { label: 'Настройка веб-интерфейса TRASSIR', url: 'https://trassir.com/software-updates/manual/setup-sdk-setup.html' };
const trassirWall = { label: 'Стена камер TRASSIR Cloud', url: 'https://trassir.com/software-updates/manual/cloud-wall.html' };
const trassirTube = { label: 'Инструкция TRASSIR Tube', url: 'https://trassir.com/software-updates/manual/cloud-trassir-tube.html' };
const ivideonAccess = { label: 'Доступ к камерам Ivideon', url: 'https://support.ivideon.com/l_ENG/knowledge_base/item/171773' };
const ivideonArchive = { label: 'Просмотр архива Ivideon', url: 'https://support.ivideon.com/l_eng/knowledge_base/item/171749?sid=41333' };
const lineWeb = { label: 'Веб-клиент «Линия»', url: 'https://devline.ru/files/line_rukovodstvo_2026.pdf#page=77' };
const lineCloud = { label: 'Просмотр через «Линия Облако»', url: 'https://devline.ru/line-cloud/' };

function links(help, docs = []) {
  return { kind: 'links', label: 'Готовые ссылки', help, docs, fields: [liveUrl, archiveUrl] };
}

function viewer(label, url, fields, help, docs) {
  return { kind: 'viewer', label, urlField: url.key, fields: [{ ...url, schemes: webSchemes }, ...fields], help, docs };
}

function rtspAddress(help, docs = []) {
  return { kind: 'stream-url', label: 'Готовый адрес RTSP / RTSPS', fields: [rtspUrl, archiveUrl], help, docs };
}

function webViewer(help, docs = []) {
  return viewer('Веб-клиент камеры или регистратора', serverUrl, [archiveOnPage, archiveUrl], help, docs);
}

export const cameraSourceProviders = {
  url: { label: 'Другой провайдер', methods: {
    links: links('Вставьте ссылку на видео или страницу просмотра. Если у архива отдельный адрес, добавьте его вторым полем.'),
    'rtsp-url': rtspAddress('Возьмите адрес потока из настроек камеры, ONVIF-клиента или регистратора. Проверьте его из сети, в которой будут смотреть камеру. Для записей укажите отдельную ссылку, если она доступна.'),
    web: webViewer('Откройте веб-клиент под учётной записью зрителя и скопируйте адрес рабочей страницы. Если в этом же окне доступен архив, отметьте это в форме.'),
  } },
  imou: { label: 'Imou / Imou Life', account: {
    label: 'Подключение аккаунта Imou Life',
    note: 'Для входа через Imou Life нужен одобренный Imou OAuth-проект Solve и проверка на камере филиала. Для эфира уже можно использовать адрес поддерживаемой камеры или регистратора.',
    docs: [imouCloud],
  }, methods: {
    'rtsp-url': rtspAddress('Уточните поддержку RTSP или ONVIF у вашей модели. Возьмите полный адрес потока из документации камеры, ONVIF-клиента или настроек регистратора. Адрес архива можно указать отдельно.', [imouNetwork]),
    web: webViewer('Если устройство подключено к регистратору или системе видеонаблюдения с веб-просмотром, откройте нужную камеру и скопируйте адрес страницы. Укажите, где открывается архив.', [imouNetwork]),
    links: links('Вставьте готовые ссылки на эфир и архив из системы, к которой подключена камера Imou.', [imouNetwork]),
  } },
  hikvision: { label: 'Hikvision / Hik-Connect', account: {
    label: 'Подключение через Hik-Connect for Teams',
    note: 'Для облачной интеграции требуется режим Teams, ключи Team OpenAPI и доступ к документации Hikvision. Вход в личный Hik-Connect доступен в сервисе Hikvision.',
    docs: [hikCloud],
  }, methods: {
    recorder: { kind: 'recorder', label: 'Камера или регистратор по RTSP', fields: recorderFields(streams), docs: [hikRtsp, hikCloud],
      help: 'Возьмите IP-адрес и порт в сетевых настройках устройства. Для отдельной камеры обычно используется канал 1. Solve составит адрес эфира. Если устройство требует вход, выполните его в проигрывателе. Для архива укажите адрес страницы просмотра записей, если он доступен.' },
    web: webViewer('Скопируйте рабочий адрес веб-клиента камеры или регистратора Hikvision. Проверьте доступ сотрудника к нужному каналу и архиву.', [hikRtsp, hikCloud]),
    links: links('Вставьте готовые ссылки из веб-интерфейса оборудования или вашей интеграции Hik-Connect Team. Серийный номер и QR из мобильного приложения адрес видео не заменяют.', [hikRtsp, hikCloud]),
  } },
  dahua: { label: 'Dahua / DMSS', account: {
    label: 'Подключение через Dahua DoLynk или DSS',
    note: 'Для интеграции потребуется проект в DoLynk Developer или совместимая установка DSS с доступом к её API. DMSS позволяет выдавать права на камеру другим пользователям приложения.',
    docs: [dahuaCloud, dahuaDss, dmss],
  }, methods: {
    recorder: { kind: 'recorder', label: 'Камера или регистратор по RTSP',
      fields: recorderFields([...streams, { value: 'sub2', label: 'Второй дополнительный' }]), docs: [dahuaRtsp, dmss],
      help: 'Возьмите IP-адрес, порт и номер канала в настройках камеры или регистратора Dahua. Solve составит адрес эфира. Войдите в проигрывателе, если устройство запросит доступ. Для архива можно указать веб-страницу воспроизведения регистратора.' },
    web: webViewer('Скопируйте рабочий адрес веб-клиента камеры или регистратора Dahua. Проверьте доступ к каналу и записям под учётной записью сотрудника.', [dahuaRtsp, dmss]),
    links: links('Вставьте готовые ссылки из веб-интерфейса Dahua или вашей облачной интеграции. DMSS передаёт доступ к устройству пользователю приложения. Для этой формы нужна ссылка на видео или страницу просмотра.', [dahuaRtsp, dmss]),
  } },
  ezviz: { label: 'EZVIZ', account: {
    label: 'Подключение через EZVIZ Open Platform',
    note: 'Для интеграции с аккаунтом потребуется проект разработчика и подтверждение доступного веб-сценария для региона филиала.',
    docs: [ezvizCloud],
  }, methods: {
    'rtsp-url': rtspAddress('Проверьте поддержку RTSP или ONVIF у вашей модели EZVIZ. Укажите полный адрес потока, полученный в локальной сети от камеры или регистратора. При наличии добавьте отдельную ссылку просмотра записей.', [ezvizNetwork]),
    web: webViewer('Если камера подключена к регистратору или видеосервису с веб-клиентом, укажите проверенный адрес просмотра. Настройте права на эфир и архив у источника.', [ezvizNetwork]),
    links: links('Вставьте готовые ссылки просмотра из системы, к которой подключена камера EZVIZ.', [ezvizNetwork]),
  } },
  trassir: { label: 'TRASSIR', methods: {
    web: viewer('Веб-клиент сервера', serverUrl, [archiveOnPage, archiveUrl],
      'В настройках веб-сервера TRASSIR разрешите доступ из браузера и скопируйте адрес веб-интерфейса. Для просмотра войдите под пользователем с правом на нужный канал. Если архив открывается в этом же клиенте, отметьте это в форме.', [trassirWeb]),
    cloud: viewer('Личный кабинет TRASSIR Cloud', cameraUrl, [archiveOnPage],
      'Откройте «Стена» в TRASSIR Cloud, выберите канал и скопируйте адрес страницы из браузера. Если адрес ведёт на общую стену, выберите нужную камеру после входа. Для архива нужен соответствующий доступ.', [trassirWall]),
    tube: viewer('Публичная ссылка TRASSIR Tube', cameraUrl, [archiveOnPage],
      'На «Стене» откройте меню канала → TRASSIR Tube, включите публичный доступ и скопируйте ссылку для просмотра. Если вы открыли архив в настройках Tube, включите его здесь. Ссылка доступна всем, у кого она есть.', [trassirTube]),
    links: links('Вставьте действующие ссылки на эфир и архив. Адрес потока, полученный через SDK, может действовать только в рамках сессии. Для ежедневного просмотра удобнее сохранить адрес веб-клиента.', [trassirWeb, trassirWall]),
  } },
  ivideon: { label: 'Ivideon', methods: {
    page: viewer('Личный кабинет Ivideon', cameraUrl, [archiveOnPage],
      'В личном кабинете откройте камеру и скопируйте адрес страницы из браузера. Для закрытой камеры предоставьте сотруднику доступ в Ivideon. Записи открываются на шкале времени того же проигрывателя, если настроен архив.', [ivideonAccess, ivideonArchive]),
    public: viewer('Публичная ссылка Ivideon', cameraUrl, [archiveOnPage],
      'В меню камеры откройте «Публичный доступ» и скопируйте ссылку. Если для этой трансляции включён облачный архив, отметьте его в форме SOLVE. Ссылка доступна всем, у кого она есть.', [
        { label: 'Публикация ссылки Ivideon', url: 'https://support.ivideon.com/l_rus/knowledge_base/item/171786' },
        { label: 'Архив в публичной трансляции', url: 'https://support.ivideon.com/l_rus/knowledge_base/item/171797?b_from_widget=1' },
      ]),
    links: links('Вставьте отдельные ссылки на эфир и архив, если они уже есть. Если эфир и шкала записей находятся на одной странице, выберите личный кабинет или публичную ссылку.', [ivideonArchive]),
  } },
  line: { label: 'Линия / Линия Облако', methods: {
    web: viewer('Веб-клиент «Линия»', serverUrl, [archiveOnPage, archiveUrl],
      'Откройте веб-сервер регистратора «Линия» или перейдите к просмотру из «Линия Облако» и скопируйте адрес. В веб-клиенте выберите камеру. Для архива включите доступ для пользователя и отметьте, если архив открывается в том же клиенте.', [lineWeb, lineCloud]),
    links: links('Вставьте готовую ссылку от регистратора или ретранслятора «Линия Облако». Если у архива отдельный адрес, укажите его вторым полем.', [lineCloud,
      { label: 'Ретрансляция «Линия Облако»', url: 'https://devline.ru/translation/' },
    ]),
  } },
};
