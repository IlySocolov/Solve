export const staffSmsLinkRoute = /^\/~([a-z0-9]{6})$/;

export function staffSmsMessage(phone, pin) {
  return `Логин для входа в Солв: ${phone}\nПароль: ${pin}`;
}
