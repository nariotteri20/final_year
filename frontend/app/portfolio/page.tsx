'use client'
import { useEffect, useState } from 'react'
import { ArrowsLeftRight, ArrowSquareOut, Gauge, Target, Wallet } from '@phosphor-icons/react'

interface Trade { hash: string; confidence: number; time: number; status: string; vsQuoteBps: number | null }
interface Data {
  configured: boolean; missing?: string[]; ledgerAddress?: string; wallet?: string; eth?: string; usdc?: string
  exposurePct?: number; totalTrades?: number; filledPct?: number; trades?: Trade[]
}

const STATUS_COLOR: Record<string, string> = { filled: 'var(--green)', failed: 'var(--red)', 'no outcome': 'var(--amber)' }

export default function PortfolioPage() {
  const [data, setData] = useState<Data | null>(null)
  const [error, setError] = useState('')

  useEffect(() => {
    fetch('/api/portfolio')
      .then(async r => { const d = await r.json(); if (!r.ok) throw new Error(d.error); setData(d) })
      .catch(e => setError(e.message))
  }, [])

  const ready = data?.configured
  const message = error ? `Could not read the chain: ${error}`
    : !data ? 'Reading Base Sepolia…'
    : !ready ? `Not connected yet. Set ${data.missing?.join(', ')} in frontend/.env.`
    : !data.trades?.length ? 'No trades recorded yet.' : ''

  return (
    <main style={{ minHeight: '100vh', background: 'var(--bg)' }}>
      <div className="section" style={{ paddingTop: 160 }}>
        <div style={{ marginBottom: 40 }}>
          <span className="tag" style={{ marginBottom: 16 }}>Performance</span>
          <h1 style={{ fontSize: 'clamp(2rem,4vw,3rem)', marginBottom: 12 }}>Trade Portfolio</h1>
          <p style={{ fontSize: '0.9375rem', lineHeight: 1.6, color: 'var(--fg-2)', maxWidth: 520 }}>
            What the executor wallet holds now, and how its recorded swaps filled. Read live from Base Sepolia.
          </p>
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: 12, marginBottom: 40 }}>
          <Stat label="Test ETH" value={ready ? Number(data!.eth).toFixed(4) : '—'} sub="Executor wallet" icon={<Wallet size={20} />} />
          <Stat label="Test USDC" value={ready ? Number(data!.usdc).toFixed(2) : '—'} sub={ready ? `${data!.exposurePct}% of the wallet` : 'Executor wallet'} icon={<Gauge size={20} />} />
          <Stat label="Trades" value={ready ? String(data!.totalTrades) : '—'} sub="With a recorded outcome" icon={<ArrowsLeftRight size={20} />} />
          <Stat label="Filled" value={ready && data!.totalTrades ? `${data!.filledPct}%` : '—'} sub="Swaps that confirmed" icon={<Target size={20} />} />
        </div>

        <div className="bento" style={{ overflow: 'hidden' }}>
          <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border)' }}>
            <h2 style={{ fontSize: '1.1rem' }}>Recent swaps</h2>
            <p style={{ fontSize: '0.8rem', color: 'var(--fg-3)', marginTop: 4 }}>
              “Against quote” compares the USDC received with the quoted amount. It is not profit or loss.
            </p>
          </div>
          {message ? (
            <p style={{ padding: 40, textAlign: 'center', color: error ? 'var(--red)' : 'var(--fg-3)', fontSize: '0.875rem' }}>{message}</p>
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table style={{ width: '100%', minWidth: 640, borderCollapse: 'collapse', fontSize: '0.85rem' }}>
                <thead>
                  <tr style={{ textAlign: 'left', color: 'var(--fg-3)', borderBottom: '1px solid var(--border)' }}>
                    {['Time', 'Status', 'Against quote', 'AI confidence', 'Decision'].map(h => <th key={h} style={{ padding: '12px 24px', fontWeight: 500 }}>{h}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {data!.trades!.map(t => (
                    <tr key={t.hash} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={cell}>{new Date(t.time).toLocaleString()}</td>
                      <td style={{ ...cell, color: STATUS_COLOR[t.status] }}>{t.status}</td>
                      <td style={cell}>{t.status === 'filled' ? `${(t.vsQuoteBps! / 100).toFixed(2)}%` : '—'}</td>
                      <td style={cell}>{t.confidence}%</td>
                      <td style={{ ...cell, fontFamily: 'var(--font-mono)', fontSize: '0.75rem' }}>{t.hash.slice(0, 12)}…</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {ready && (
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', marginTop: 20, fontSize: '0.8rem' }}>
            <Explorer address={data!.wallet!} label="Executor wallet" />
            <Explorer address={data!.ledgerAddress!} label="ReputationLedger contract" />
          </div>
        )}
      </div>
    </main>
  )
}

const cell = { padding: '14px 24px' }

function Explorer({ address, label }: { address: string; label: string }) {
  return (
    <a className="tx-link" href={`https://sepolia.basescan.org/address/${address}`} target="_blank" rel="noreferrer" style={{ display: 'inline-flex', alignItems: 'center', gap: 6 }}>
      {label} <ArrowSquareOut size={13} />
    </a>
  )
}

function Stat({ label, value, sub, icon }: { label: string; value: string; sub: string; icon: React.ReactNode }) {
  return (
    <div className="bento" style={{ padding: 20 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', color: 'var(--fg-3)', marginBottom: 12, fontSize: '0.8rem' }}>{label}{icon}</div>
      <div style={{ fontSize: '1.5rem', marginBottom: 4 }}>{value}</div>
      <div style={{ fontSize: '0.75rem', color: 'var(--fg-3)' }}>{sub}</div>
    </div>
  )
}
