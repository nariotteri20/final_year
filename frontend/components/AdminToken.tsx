'use client'
import { useEffect, useState } from 'react'

const KEY = 'axiom-admin-token'

/** Kept for this browser tab only. */
export function adminHeaders(): Record<string, string> {
  try { return { 'x-admin-token': sessionStorage.getItem(KEY) ?? '' } } catch { return {} }
}

export default function AdminToken() {
  const [value, setValue] = useState('')
  useEffect(() => { try { setValue(sessionStorage.getItem(KEY) ?? '') } catch { } }, [])
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
      <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--fg-3)' }}>
        Admin token
      </span>
      <input
        type="password"
        autoComplete="off"
        value={value}
        onChange={e => { setValue(e.target.value); try { sessionStorage.setItem(KEY, e.target.value.trim()) } catch { } }}
        placeholder="ADMIN_TOKEN from frontend/.env"
        style={{
          width: '100%', padding: '9px 12px', background: 'white', color: 'var(--fg)',
          border: '1px solid var(--border-md)', borderRadius: 'var(--radius-md)',
          fontFamily: 'var(--font-mono)', fontSize: '0.75rem',
        }}
      />
    </label>
  )
}
