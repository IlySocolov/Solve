import { maxAttachmentName, maxAttachmentType } from './service-messenger.mjs';
import { RequestError } from './orders.mjs';

const prefix = 'detailing-demo:';
const minutes = 60_000;
const limits = { sessions: 64, sessionLifetime: 30 * minutes, sent: 24, attachment: 8 * 1024 * 1024 };
const examples = [
  ['max-studio', 'max', 'Марина · полировка', '+70000000121', [
    ['incoming', 'Добрый день! Можно посмотреть, сколько стоит полировка кузова?'],
    ['outgoing', 'Здравствуйте! Скажите модель автомобиля. После осмотра уточним стоимость и сроки.'],
    ['incoming', 'BMW X3. Хочу убрать мелкие царапины и защитить кузов.'],
  ]],
  ['max-film', 'max', 'Дмитрий · защитная плёнка', '+70000000122', [
    ['incoming', 'Подскажите, когда можно заехать на оклейку фар?'],
    ['outgoing', 'Можем начать с осмотра фар и согласовать объём работ.',
      { name: 'Памятка по защитной плёнке.pdf', type: 'application/pdf', size: 18496 }],
    ['incoming', 'Подойдёт суббота утром?'],
  ]],
  ['telegram-interior', 'telegram', 'Анна · химчистка салона', '+70000000123', [
    ['incoming', 'Здравствуйте! Нужна химчистка салона перед продажей.'],
    ['outgoing', 'Здравствуйте. Подберём комплекс под состояние салона.'],
    ['incoming', 'Привезу машину к открытию. Сможете выдать вечером?'],
  ]],
  ['avito-glass', 'avito', 'Игорь · антидождь', '+70000000124', [
    ['incoming', 'Добрый день. Хочу нанести антидождь на лобовое и боковые стёкла.'],
    ['outgoing', 'Подготовим стёкла и предложим подходящий состав.'],
  ]],
  ['whatsapp-leather', 'whatsapp', 'Ольга · уход за кожей', '+70000000125', [
    ['incoming', 'Есть свободное время на уход за кожаными сиденьями?'],
    ['outgoing', 'Есть окно во второй половине дня. Будет удобно?'],
    ['incoming', 'Да, подходит. Запишите, пожалуйста.'],
  ]],
];

const channels = [...new Set(examples.map(([, provider]) => provider))]
  .map((provider) => ({ id: prefix + provider, provider, name: 'Тестовый канал', demo: true }));

export const isDetailingDemoConversation = (id) => typeof id === 'string' && id.startsWith(prefix);

function timeline(now) {
  return new Map(examples.map(([slug, provider, name, phone, history], track) => {
    const id = prefix + slug;
    const messages = history.map(([direction, text, attachment], index) => ({
      id: `${id}:${index}`, direction, text, createdAt: new Date(now - (5 * track + history.length - index) * minutes).toISOString(),
      ...(attachment && { attachment }),
    }));
    return [id, { id, provider, name, phone, messages, viewed: slug === 'avito-glass' ? messages.length : 0 }];
  }));
}

function summary(thread) {
  const { id, provider, name, phone, messages, viewed } = thread;
  const last = messages.at(-1);
  return {
    id, provider, name, phone, canSend: true, demo: true,
    preview: (last.text || last.attachment?.name || '').slice(0, 200), updatedAt: last.createdAt,
    unread: messages.slice(viewed).filter(({ direction }) => direction === 'incoming').length,
  };
}

function attachmentDetails(value) {
  if (value == null) return undefined;
  const { name, type, base64 } = value;
  const safeName = maxAttachmentName(name);
  const safeType = maxAttachmentType(type);
  const size = typeof base64 === 'string' ? Buffer.byteLength(base64, 'base64') : 0;
  if (!safeName || !safeType || size < 1 || size > limits.attachment ||
      base64.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/u.test(base64)) {
    throw new RequestError(400, 'Выберите файл размером до 8 МБ.', 'DEMO_MESSENGER_ATTACHMENT_INVALID');
  }
  // The demo records the attachment's label only. File content is discarded after the request.
  return { name: safeName, type: safeType, size };
}

export function createDetailingDemoMessenger({ clock = Date.now } = {}) {
  const sessions = new Map();

  function session(scope, create = true) {
    if (typeof scope !== 'string' || !scope) throw new RequestError(401, 'Войдите в сервис повторно.');
    const now = clock();
    const saved = sessions.get(scope);
    if (saved?.until > now) {
      saved.until = now + limits.sessionLifetime;
      sessions.delete(scope);
      sessions.set(scope, saved);
      return saved;
    }
    if (!create) return null;
    for (const [key, active] of sessions) if (active.until <= now) sessions.delete(key);
    if (sessions.size >= limits.sessions) sessions.delete(sessions.keys().next().value);
    const created = { threads: timeline(now), until: now + limits.sessionLifetime };
    sessions.set(scope, created);
    return created;
  }

  function conversation(scope, id, create = true) {
    const thread = session(scope, create)?.threads.get(id);
    if (!thread) throw new RequestError(404, 'Тестовая переписка не найдена.');
    return thread;
  }

  function inbox(scope, { readOnly = false } = {}) {
    const current = session(scope, !readOnly);
    if (!current) return null;
    const entries = Array.from(current.threads.values(), summary)
      .map((entry) => readOnly ? { ...entry, canSend: false } : entry)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt));
    return { connections: channels, conversations: entries, unread: entries.reduce((sum, entry) => sum + entry.unread, 0) };
  }

  return {
    inbox,
    messages(scope, id, { readOnly = false } = {}) {
      const { messages } = conversation(scope, id, !readOnly);
      return { messages, readThrough: messages.at(-1).id };
    },
    markRead(scope, id, through) {
      const thread = conversation(scope, id);
      const index = thread.messages.findIndex((message) => message.id === through);
      if (index < 0) throw new RequestError(404, 'Сообщение не найдено в этой переписке.');
      thread.viewed = Math.max(thread.viewed, index + 1);
      return { unread: inbox(scope).unread };
    },
    send(scope, id, input, authorize = () => {}) {
      const thread = session(scope, false)?.threads.get(id);
      const { requestId } = input ?? {};
      const text = typeof input?.text === 'string' ? input.text.trim() : '';
      const attachment = attachmentDetails(input?.attachment);
      if (typeof requestId !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/iu.test(requestId) ||
          text.length > 4000 || (!text && !attachment)) {
        throw new RequestError(400, 'Проверьте текст сообщения и вложение.', 'DEMO_MESSENGER_MESSAGE_INVALID');
      }
      const messageId = `${id}:sent:${requestId}`;
      const previous = thread?.messages.find((message) => message.id === messageId);
      if (previous) {
        if (previous.text !== text || JSON.stringify(previous.attachment) !== JSON.stringify(attachment)) {
          throw new RequestError(409, 'Сообщение уже добавлено. Отправьте новое сообщение.');
        }
        return { message: previous };
      }
      authorize();
      const writableThread = thread ?? conversation(scope, id);
      if (writableThread.messages.filter(({ id: saved }) => saved.startsWith(`${id}:sent:`)).length >= limits.sent) {
        throw new RequestError(429, 'Достигнут лимит тестовых сообщений в этой переписке.', 'DEMO_MESSENGER_LIMIT');
      }
      const message = { id: messageId, text, direction: 'outgoing', createdAt: new Date(clock()).toISOString(),
        ...(attachment && { attachment }) };
      writableThread.messages.push(message);
      return { message };
    },
  };
}
