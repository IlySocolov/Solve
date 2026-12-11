export function messengerAccountName(account, peers, fallback) {
  const name = account.name || fallback
  if (!peers.some(peer => peer.id !== account.id && (peer.name || fallback) === name)) return name
  return `${name} · …${account.id.slice(-6)}`
}
