import { createExolveConnection, sendExolveRecording } from './exolve-connection.mjs';
import { exolveJournalDay, inspectionKey, inspectExolve } from './exolve-inspection.mjs';
import { requestBody, sendJson } from './http.mjs';
import { sendNotificationStream } from './notification-stream.mjs';
import { RequestError } from './orders.mjs';

const exolveRoute = /^\/api\/telephony\/exolve\/(inspect|connection(?:\/refresh)?|calls|events(?:\/settings)?|recording\/(\d{1,20}))$/;

export function createExolveWorkspaceRoute(db, databasePath, branchEnterprise, {
  production, inspect = inspectExolve, connectionFactory = createExolveConnection, callbackResolutions,
} = {}) {
  let connection;
  const isProduction = () => production ?? (process.env.CRM_MODE === 'saas');
  const getConnection = () => connection ??= connectionFactory(db, databasePath, { bindToWorkspace: isProduction() });

  function profile() {
    if (isProduction() && !branchEnterprise) return null;
    const { connectedAt, inspection } = getConnection().connection();
    const numbers = inspection?.numbers ?? [];
    return {
      connectedAt,
      applicationIds: numbers.flatMap(({ applicationId }) => applicationId ? [applicationId] : []),
      numbers: numbers.flatMap(({ number }) => number ? [number] : []),
    };
  }

  async function cachedCall(day, id) {
    const result = await getConnection().cachedJournal(day);
    return result?.calls.find(call => call.id === id);
  }

  async function handle(request, response, url, authContext) {
    const match = exolveRoute.exec(url.pathname);
    if (!match) return false;
    const liveProduction = isProduction();
    const enterprise = branchEnterprise ?? 'service';
    if ((liveProduction && !authContext.tenant) || ((liveProduction || authContext.tenant) && !branchEnterprise) ||
        (url.searchParams.get('enterprise') ?? enterprise) !== enterprise) {
      throw new RequestError(404, 'Раздел недоступен.');
    }
    const [, action, recordingId] = match;
    const inspecting = action === 'inspect';
    const refreshing = action === 'connection/refresh';
    const modifying = inspecting || refreshing;
    const management = modifying || action === 'connection' || action === 'events/settings';
    const { method } = request;
    if (modifying ? method !== 'POST' : method !== 'GET' && !(recordingId && method === 'HEAD')) {
      throw new RequestError(405, 'Действие недоступно.');
    }

    const session = authContext.requireServiceSession(request);
    function authorize() {
      const current = authContext.requireServiceSession(request);
      if (session.editScope ? current.editScope !== session.editScope : current !== session) {
        throw new RequestError(401, 'Войдите в сервис повторно.');
      }
      if (management && (authContext.tenant ? current.canManageTelephony ?? current.canManageMessengers
        : current.canEditClosedOrders) !== true) {
        throw new RequestError(403, 'Настройки телефонии доступны владельцу или управляющему.');
      }
      if (!management && authContext.tenant && (current.canUseTelephony ?? current.canUseMessenger) !== true) {
        throw new RequestError(403, 'У вашей учётной записи нет доступа к телефонии.');
      }
      if (management) return authContext.branchPlugins?.requireEnabled('telephony');
      return authContext.branchPlugins?.requireAvailable('telephony');
    }
    authorize();
    const live = authContext.exolveLive;

    if (action === 'events') {
      let observed = new Set();
      await sendNotificationStream(response, () => {
        const plugin = authorize();
        const snapshot = live?.snapshot() ?? { enabled: false, calls: [] };
        if (!plugin) return snapshot;
        const receivesLive = plugin.status === 'ready';
        const calls = snapshot.calls.filter(({ id }) => receivesLive || observed.has(id));
        observed = new Set(calls.map(({ id }) => id));
        return { enabled: snapshot.enabled && (receivesLive || calls.some(({ endedAt }) => !endedAt)), calls };
      }, { event: 'call', ...(liveProduction && { closeWhen: ({ enabled }) => !enabled }) });
    } else if (action === 'events/settings') {
      sendJson(response, 200, live?.settings(profile()?.connectedAt) ?? { callbackUrl: null });
    } else if (modifying) {
      const hasBody = request.headers['transfer-encoding'] || Number(request.headers['content-length']) > 0;
      const input = inspecting || hasBody ? await requestBody(request, 4096) : {};
      authorize();
      authContext.limitTelephonyAction?.();
      if (refreshing) sendJson(response, 200, await getConnection().refresh(authorize));
      else {
        const key = inspectionKey(input.apiKey);
        const result = await inspect(key);
        authorize();
        const saved = getConnection().save(key, result);
        if (result.authentication === 'verified') live?.connectionChanged(saved.connectedAt);
        sendJson(response, 200, saved);
      }
    } else if (action === 'connection') {
      sendJson(response, 200, getConnection().connection());
    } else if (recordingId) {
      const audio = await getConnection().recording(recordingId, authorize);
      sendExolveRecording(request, response, audio);
    } else {
      const day = exolveJournalDay(url.searchParams.get('day'));
      const journal = await getConnection().journal(day);
      const plugin = authorize();
      const receivesLive = !plugin || plugin.status === 'ready';
      sendJson(response, 200, {
        ...journal,
        ...(authContext.tenant && callbackResolutions && { calls: callbackResolutions.decorate(journal.calls, 'exolve', journal.connectedAt, day) }),
        ...(plugin && { receivesNotifications: receivesLive }),
        ...((liveProduction || live) && { liveEnabled: receivesLive && Boolean(live?.snapshot().enabled) }),
      });
    }
    return true;
  }

  return { handle, profile, cachedCall };
}
