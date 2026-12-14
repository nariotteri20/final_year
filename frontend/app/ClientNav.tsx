"use client"

import { useState, useEffect } from 'react'
import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { List, X } from '@phosphor-icons/react'

const LINKS = [
  { href: '/#how-it-works', label: 'How it works' },
  { href: '/agents', label: 'Agents' },
  { href: '/terminal', label: 'Terminal' },
  { href: '/portfolio', label: 'Portfolio' },
  { href: '/history', label: 'History' },
  { href: '/verify', label: 'Verify' },
]

export default function ClientNav() {
  const [mounted, setMounted] = useState(false)
  const [open, setOpen] = useState(false)
  const path = usePathname()
  useEffect(() => setMounted(true), [])

  // Render a height placeholder on server so layout doesn't shift
  if (!mounted) {
    return <div style={{ height: 64, flexShrink: 0 }} />
  }

  return (
    <nav className="nav">
      <Link href="/" className="nav-logo">Axiom-Fi</Link>
      <div id="nav-links" className={`nav-links ${open ? 'open' : ''}`}>
        {LINKS.map(l => (
          <Link
            key={l.href}
            href={l.href}
            className={`nav-link ${path === l.href ? 'active' : ''}`}
            aria-current={path === l.href ? 'page' : undefined}
            onClick={() => setOpen(false)}
          >
            {l.label}
          </Link>
        ))}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
        <Link href="/onboard" className="nav-cta" onClick={() => setOpen(false)}>Launch App</Link>
        <button
          className="nav-menu-btn"
          aria-label={open ? 'Close menu' : 'Open menu'}
          aria-expanded={open}
          aria-controls="nav-links"
          onClick={() => setOpen(o => !o)}
        >
          {open ? <X size={18} /> : <List size={18} />}
        </button>
      </div>
    </nav>
  )
}
