const publicOrigin = 'https://solveerp.ru';
const singleUnicodeSmsLength = 70;

export const staffSmsLinkRoute = /^\/~([a-z0-9]{6})$/;

export function staffSmsMessage(alias, phone, pin) {
  const link = `${publicOrigin}/~${alias}`;
  const format = (separator) => `Solve\nЛогин${separator}${phone}\nПароль${separator}${pin}\n${link}`;
  const message = format(': ');
  return message.length <= singleUnicodeSmsLength ? message : format(':');
}
