import { useState } from 'react'
import { minimumPasswordLength } from '../../shared/password-policy.mjs'
import { Button, Dialog, Field, Form, Info } from './AdminUI.jsx'
import { platformRequest } from './adminApi.js'

export default function ClientPasswordDialog({ member, companyId, loginUrl, ensureSession, notify, close }) {
  const [password, setPassword] = useState('')
  const [visible, setVisible] = useState(false)
  const [savedPassword, setSavedPassword] = useState('')

  function generate() {
    const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
    const bytes = window.crypto.getRandomValues(new Uint8Array(24))
    setPassword(Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join(''))
    setVisible(true)
  }

  async function save() {
    const company = encodeURIComponent(companyId)
    const user = encodeURIComponent(member.userId)
    try {
      await platformRequest(`client-access/${company}/${user}/password`, 'POST', { password })
      setSavedPassword(password)
      setPassword('')
    } catch (error) {
      if (error.status === 401) ensureSession?.()
      throw error
    }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(`Вход в сервис SOLVE\n${loginUrl}\nЛогин: ${member.email}\nПароль: ${savedPassword}`)
      notify?.('Данные для входа скопированы')
    } catch {
      notify?.('Скопируйте пароль из поля вручную')
    }
  }

  return <Dialog title="Сбросить пароль" description={member.email} onClose={close}>
    {savedPassword ? <>
      <Info>Пароль сохранён. Передайте клиенту новые данные для входа.</Info>
      <Field label="Новый пароль" value={savedPassword} readOnly onFocus={(event) => event.target.select()} />
      <footer className="pa-form-actions">
        <Button onClick={close}>Готово</Button>
        <Button variant="primary" icon="link" onClick={copy}>Скопировать данные для входа</Button>
      </footer>
    </> : <Form submit={save} submitLabel="Сохранить пароль" cancel={close}>
      <div className="full">
        <Info>Пароль изменится во всех компаниях этого логина. Клиенту потребуется войти снова.</Info>
      </div>
      <Field label="Новый пароль" full hint={`От ${minimumPasswordLength} до 256 символов`}
        type={visible ? 'text' : 'password'} value={password}
        onChange={(event) => setPassword(event.target.value)} autoComplete="new-password" autoCapitalize="none"
        spellCheck={false} minLength={minimumPasswordLength} maxLength={256} required />
      <div className="pa-inline full">
        <Button onClick={generate}>Сгенерировать пароль</Button>
        <Button variant="inline" onClick={() => setVisible((value) => !value)}>{visible ? 'Скрыть пароль' : 'Показать пароль'}</Button>
      </div>
    </Form>}
  </Dialog>
}
