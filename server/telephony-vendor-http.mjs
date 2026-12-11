import { RequestError } from './orders.mjs';

const moscowClock = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Europe/Moscow', dateStyle: 'short', timeStyle: 'medium',
});

export function vendorDate(ms) {
  return moscowClock.format(ms);
}

export function vendorError(message, status = 502) {
  return new RequestError(status, message, 'TELEPHONY_PROVIDER');
}

export async function vendorResponse(fetcher, url, init, signal, allowedStatuses = []) {
  let response;
  try {
    response = await fetcher(url, { ...init, signal, redirect: 'error' });
  } catch {
    throw vendorError('Не удалось связаться с провайдером телефонии.');
  }
  if (response.ok || allowedStatuses.includes(response.status)) return response;
  await response.body?.cancel().catch(() => {});
  if (response.status === 401 || response.status === 403) {
    throw vendorError('Провайдер отклонил доступ. Проверьте реквизиты, права API и ограничения по IP.', 422);
  }
  if (response.status === 429) throw vendorError('Провайдер ограничил частоту запросов. Повторите позже.', 429);
  throw vendorError('Провайдер телефонии не смог обработать запрос.');
}

export async function vendorBytes(response, limit) {
  if (!response.body) return Buffer.alloc(0);
  if (Number(response.headers.get('content-length')) > limit) {
    await response.body.cancel().catch(() => {});
    throw vendorError('Ответ провайдера превышает допустимый размер.');
  }
  let size = 0;
  const chunks = [];
  try {
    for await (const chunk of response.body) {
      size += chunk.length;
      if (size > limit) throw vendorError('Ответ провайдера превышает допустимый размер.');
      chunks.push(chunk);
    }
  } catch (error) {
    if (error instanceof RequestError) throw error;
    throw vendorError('Провайдер прервал передачу данных.');
  }
  return Buffer.concat(chunks, size);
}

export async function vendorText(response, limit = 1048576) {
  return (await vendorBytes(response, limit)).toString('utf8');
}

export async function vendorJson(fetcher, url, init, signal) {
  const body = await vendorText(await vendorResponse(fetcher, url, init, signal));
  try {
    return JSON.parse(body);
  } catch {
    throw vendorError('Провайдер вернул ответ в неподдерживаемом формате.');
  }
}
