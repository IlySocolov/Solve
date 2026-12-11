import { fileURLToPath } from 'node:url';
import { teamInvitationRoles } from '../shared/team-invitation.mjs';

const logoCid = 'solve-invitation-logo@solve';
const logoPath = fileURLToPath(new URL('../public/brand/solve-email-logo.png', import.meta.url));
const fontFamily = "font-family:Jura,'Segoe UI',Arial,sans-serif;";
const expirationFormat = new Intl.DateTimeFormat('ru-RU', {
  dateStyle: 'long', timeStyle: 'short', timeZone: 'Europe/Moscow',
});
const htmlEntities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) => htmlEntities[character]);
const roleLabels = {
  owner: 'Владелец компании', ...teamInvitationRoles,
  staff: 'Сотрудник', master: 'Мастер', accountant: 'Бухгалтер', receptionist: 'Приёмщик',
};

export function tenantInvitationMail({
  companyName, recipientName, requiresName = false, role, branchNames, expiresAt, link, assetsOrigin = link,
}) {
  const subject = 'Приглашение в Solve';
  const roleLabel = Object.hasOwn(roleLabels, role) ? roleLabels[role] : 'Участник команды';
  const deadline = `${expirationFormat.format(new Date(expiresAt))} мск`;
  const introduction = 'Вас пригласили в команду. Примите приглашение, чтобы открыть рабочее пространство компании.';
  const signIn = requiresName ? 'Введите своё ФИО, почту из приглашения и пароль.' : 'Введите почту, на которую пришло это письмо, и пароль.';
  const steps = `${signIn} Если у вас ещё нет аккаунта, задайте пароль при принятии приглашения.`;
  const ignore = 'Если вы не ожидали приглашения, просто проигнорируйте это письмо.';
  const fontUrl = new URL('/fonts/jura-variable.ttf', assetsOrigin).href;
  const branches = role === 'owner' ? [['Доступ', 'Все филиалы компании']]
    : branchNames.length ? [[branchNames.length === 1 ? 'Филиал' : 'Филиалы', branchNames.join('\n')]] : [];
  const details = [
    ['Компания', companyName],
    ...(recipientName ? [['Кому', recipientName]] : []),
    ['Роль', roleLabel],
    ...branches,
  ];
  const text = [
    subject, introduction, details.map(([label, value]) => `${label} — ${value}`).join('\n'),
    `Примите приглашение по одноразовой ссылке до ${deadline}\n${link}`, steps, ignore,
  ].join('\n\n');
  const detailRows = details.map(([label, value]) => `
    <tr>
      <td style="padding:0 20px 14px;${fontFamily}">
        <div style="font-size:13px;font-weight:600;line-height:18px;color:#62584f;">${label}</div>
        <div style="font-size:16px;font-weight:700;line-height:22px;color:#28231f;overflow-wrap:anywhere;">${escapeHtml(value).replaceAll('\n', '<br>')}</div>
      </td>
    </tr>`).join('');
  const html = `<!doctype html>
<html lang="ru">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${subject}</title>
  <!--[if !mso]><!-->
  <style>
    @font-face {
      font-family: Jura;
      src: url("${fontUrl}") format("truetype");
      font-style: normal;
      font-weight: 300 700;
      font-display: swap;
    }
  </style>
  <!--<![endif]-->
  <style>
    @media only screen and (max-width: 480px) {
      .solve-outer { padding:20px 12px !important; }
      .solve-content { padding-right:22px !important; padding-left:22px !important; }
      .solve-heading { font-size:30px !important; line-height:34px !important; }
    }
  </style>
</head>
<body style="margin:0;padding:0;background-color:#f1eeea;${fontFamily}">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#f1eeea" style="width:100%;background-color:#f1eeea;">
    <tr>
      <td class="solve-outer" align="center" style="padding:44px 16px;">
        <!--[if mso]><table role="presentation" width="560" cellspacing="0" cellpadding="0" border="0"><tr><td><![endif]-->
        <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="width:100%;max-width:560px;border:1px solid #e4dcd3;border-radius:20px;border-spacing:0;">
          <tr>
            <td class="solve-content" bgcolor="#242120" style="padding:24px 36px;background-color:#242120;border-top:4px solid #cd5700;border-radius:19px 19px 0 0;">
              <img src="cid:${logoCid}" width="130" height="35" alt="Solve" style="display:block;width:130px;height:35px;border:0;color:#ffffff;font-size:23px;font-weight:700;line-height:35px;${fontFamily}">
            </td>
          </tr>
          <tr>
            <td class="solve-content" bgcolor="#fffdfb" style="padding:32px 36px;background-color:#fffdfb;color:#28231f;text-align:left;${fontFamily}">
              <h1 class="solve-heading" style="margin:0 0 14px;font-size:38px;line-height:43px;letter-spacing:-0.8px;font-weight:700;${fontFamily}">${subject}</h1>
              <p style="margin:0 0 24px;font-size:17px;font-weight:600;line-height:24px;color:#58504a;${fontFamily}">${introduction}</p>
              <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#faf0e7" style="width:100%;background-color:#faf0e7;border:1px solid #efdfd2;border-radius:12px;">
                <tr><td height="16" style="height:16px;font-size:0;line-height:0;">&nbsp;</td></tr>${detailRows}
              </table>
              <p style="margin:22px 0 18px;font-size:15px;font-weight:600;line-height:22px;color:#58504a;${fontFamily}">${steps}</p>
              <table role="presentation" cellspacing="0" cellpadding="0" border="0">
                <tr>
                  <td bgcolor="#b84b00" style="background-color:#b84b00;border-radius:9px;mso-padding-alt:13px 22px;">
                    <a href="${escapeHtml(link)}" style="display:inline-block;padding:13px 22px;color:#ffffff;text-decoration:none;font-size:16px;line-height:20px;font-weight:700;mso-padding-alt:0;${fontFamily}">Принять приглашение</a>
                  </td>
                </tr>
              </table>
              <p style="margin:14px 0 0;font-size:14px;font-weight:600;line-height:20px;color:#62584f;${fontFamily}">Одноразовая ссылка действует до <strong>${escapeHtml(deadline)}</strong>.</p>
            </td>
          </tr>
          <tr>
            <td class="solve-content" bgcolor="#f8f4ef" style="padding:16px 36px;background-color:#f8f4ef;border-top:1px solid #eee5db;border-radius:0 0 19px 19px;text-align:left;font-size:14px;font-weight:600;line-height:20px;color:#62584f;${fontFamily}">${ignore}</td>
          </tr>
        </table>
        <!--[if mso]></td></tr></table><![endif]-->
      </td>
    </tr>
  </table>
</body>
</html>`;
  return {
    subject, text, html,
    attachments: [{ filename: 'solve-logo.png', path: logoPath, cid: logoCid, contentType: 'image/png' }],
  };
}
