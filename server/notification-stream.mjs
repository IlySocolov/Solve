import { createHash, randomUUID } from 'node:crypto';

const activeStreams = new Map();
const checkInterval = 2_000;
const heartbeatInterval = 15_000;
const headers = {
  'Content-Type': 'text/event-stream; charset=utf-8',
  'Cache-Control': 'no-store, no-transform',
  'X-Accel-Buffering': 'no',
};
let draining = false;

export function createWorkspaceRevision(db) {
  const epoch = randomUUID();
  const counters = db.prepare('SELECT total_changes() AS changes, data_version AS dataVersion FROM pragma_data_version');
  return () => {
    const { changes, dataVersion } = counters.get();
    return { revision: createHash('sha256').update(`${epoch}:${changes}:${dataVersion}`).digest('base64url') };
  };
}

export function wakeNotificationStreams(wakeKey) {
  for (const [check, stream] of activeStreams) {
    if (wakeKey === undefined || stream.wakeKey === wakeKey) void check();
  }
}

export function closeNotificationStreams({ stopNew = false } = {}) {
  if (stopNew) draining = true;
  for (const { close } of activeStreams.values()) close();
}

export async function sendNotificationStream(response, load, { event = 'notices', intervalMs = checkInterval, closeWhen, wakeKey } = {}) {
  function reconnect() {
    response.writeHead(200, headers);
    response.end('retry: 2000\n\n');
  }
  if (draining) return reconnect();
  const initial = await load();
  if (response.destroyed || response.writableEnded) return;
  if (draining) return reconnect();
  let previous = JSON.stringify(initial);

  response.writeHead(200, headers);
  response.write(`retry: 2000\nevent: ${event}\ndata: ${previous}\n\n`);
  if (closeWhen?.(initial)) return response.end();

  let lastWrite = Date.now();
  let reading = false;
  let closed = false;
  const interval = setInterval(check, intervalMs);
  interval.unref();
  activeStreams.set(check, { close: finish, wakeKey });
  response.once('close', cleanup);
  response.once('error', cleanup);

  function cleanup() {
    closed = true;
    clearInterval(interval);
    activeStreams.delete(check);
  }

  function finish() {
    cleanup();
    if (!response.writableEnded) response.end();
  }

  async function check() {
    if (closed || reading || response.writableNeedDrain) return;
    reading = true;
    try {
      const snapshot = await load();
      if (closed) return;
      const current = JSON.stringify(snapshot);
      if (current !== previous) {
        response.write(`event: ${event}\ndata: ${current}\n\n`);
        previous = current;
        lastWrite = Date.now();
      } else if (Date.now() - lastWrite >= heartbeatInterval) {
        response.write(': heartbeat\n\n');
        lastWrite = Date.now();
      }
      if (closeWhen?.(snapshot)) finish();
    } catch {
      finish();
    } finally {
      reading = false;
    }
  }
}
