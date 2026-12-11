import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { sendExolveRecording } from './exolve-connection.mjs';
import { exolveJournalDay } from './exolve-inspection.mjs';
import { sendJson } from './http.mjs';
import { RequestError } from './orders.mjs';

const dayMs = 86400000;
const journalPath = '/api/telephony/providers/calls';
const recordPath = '/api/telephony/providers/demo-recording';
const disabledExolveJournal = '/api/telephony/exolve/calls';
const demoLabel = 'Тестовый звонок';
let recording;

const examples = [
  { minute: 565, phone: '+70000000041', direction: 'incoming', status: 'answered', duration: 26, talk: 10, recorded: true, processed: true },
  { minute: 610, phone: '+70000000042', direction: 'incoming', status: 'missed', duration: 17, talk: 0 },
  { minute: 675, phone: '+70000000043', direction: 'outgoing', status: 'answered', duration: 35, talk: 10, recorded: true, processed: true },
  { minute: 749, phone: '+70000000045', direction: 'outgoing', status: 'no-answer', duration: 24, talk: 0 },
  { minute: 910, phone: '+70000000999', direction: 'incoming', status: 'missed', duration: 20, talk: 0 },
];

export function detailingDemoCalls(day, now) {
  const midnight = Date.parse(`${day}T00:00:00+03:00`);
  const current = Date.parse(`${exolveJournalDay(null, now)}T00:00:00+03:00`);
  if (midnight > current || midnight < current - 6 * dayMs) return [];
  return examples.map(({ minute, phone, direction, status, duration, talk, recorded, processed }) => {
    const start = midnight + minute * 60000;
    const createdAt = new Date(start).toISOString();
    const endedAt = new Date(start + duration * 1000).toISOString();
    const digest = createHash('sha256').update(`${day}/${minute}`).digest('base64url');
    return {
      id: `demo:${digest}`, source: 'demo', providerLabel: demoLabel, phone, direction, status, createdAt, startedAt: createdAt, endedAt,
      durationSeconds: duration, talkSeconds: talk, recordingAvailable: Boolean(recorded), ...(processed && { processedAt: endedAt }),
    };
  }).reverse();
}

export function handleDetailingDemoTelephony(request, response, url, authContext, branchEnterprise, now = new Date()) {
  const action = url.pathname;
  if (authContext.demoDetailing !== true || authContext.tenant !== true || branchEnterprise !== 'service' ||
      ![journalPath, recordPath, disabledExolveJournal].includes(action)) return false;
  if ((url.searchParams.get('enterprise') ?? 'service') !== 'service') throw new RequestError(404, 'Раздел недоступен.');
  if (request.method !== 'GET' && !(action === recordPath && request.method === 'HEAD')) {
    throw new RequestError(405, 'Действие недоступно.');
  }
  if (authContext.requireServiceSession(request).canUseTelephony !== true) {
    throw new RequestError(403, 'У вашей учётной записи нет доступа к телефонии.');
  }
  authContext.branchPlugins?.requireAvailable('telephony');
  if (action === recordPath) {
    recording ??= readFileSync(new URL('./demo-service-call.wav', import.meta.url));
    sendExolveRecording(request, response, { data: recording, mime: 'audio/wav' });
  } else {
    const day = exolveJournalDay(url.searchParams.get('day'), now);
    if (action === journalPath) sendJson(response, 200, { configured: false, demo: true, calls: detailingDemoCalls(day, now) });
    else sendJson(response, 200, { configured: false, connectedAt: null, calls: [], liveEnabled: false });
  }
  return true;
}
