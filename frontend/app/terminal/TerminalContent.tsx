'use client'
import { useState, useRef } from 'react'
import { useRouter } from 'next/navigation'
import PipelineStatus, { type PipelineStep, type StepStatus } from '@/components/PipelineStatus'
import AdminToken, { adminHeaders } from '@/components/AdminToken'
import { REPUTATION_LEDGER_ADDRESS } from '@/lib/contracts'
import OutputFeed, { type OutputEntry, type OutputPhase } from '@/components/OutputFeed'
import { ArrowCounterClockwise } from '@phosphor-icons/react'

function ts() {
  return new Date().toLocaleTimeString('en-US', { hour12: false, hour: '2-digit', minute: '2-digit', second: '2-digit' })
}
function uid() { return Math.random().toString(36).slice(2, 10) }

const INITIAL_STEPS: PipelineStep[] = [
  { id: 'research', label: 'Research', status: 'pending', paymentAmount: '—' },
  { id: 'risk-guard', label: 'Risk Guard', status: 'pending', paymentAmount: '—' },
  { id: 'executor', label: 'Executor', status: 'pending', paymentAmount: '—' },
]

const INITIAL_PAYMENTS = [
  { label: 'Research', amount: '—', sent: false },
  { label: 'Risk Guard', amount: '—', sent: false },
  { label: 'Executor', amount: '—', sent: false },
]

const AGENT_STEPS = ['research-001', 'risk-guard-001', 'executor-001']

// Map SSE tags to phases and derive step updates
function tagToPhase(tag: string): OutputPhase {
  if (tag === 'research') return 'research'
  if (tag === 'risk-guard') return 'risk'
  if (tag === 'executor') return 'executor'
  if (tag === 'payment') return 'payment'
  if (tag === 'security') return 'security'
  return 'orchestrator'
}

export default function TerminalPage() {
  const router = useRouter()
  const [strategy, setStrategy] = useState('')
  const [running, setRunning] = useState(false)
  const [feed, setFeed] = useState<OutputEntry[]>([])
  const [steps, setSteps] = useState<PipelineStep[]>(INITIAL_STEPS)
  const [payments, setPayments] = useState(INITIAL_PAYMENTS)
  const [isComplete, setIsComplete] = useState(false)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const abortRef = useRef<AbortController | null>(null)

  function addEntry(entry: Omit<OutputEntry, 'id' | 'timestamp'>) {
    setFeed(prev => [...prev, { ...entry, id: uid(), timestamp: ts() }])
  }

  function updateStep(id: string, status: StepStatus) {
    setSteps(prev => prev.map(s => s.id === id ? { ...s, status } : s))
  }

  function sendPayment(index: number, amount?: string) {
    setPayments(prev => prev.map((p, i) => i === index ? { ...p, sent: true, amount: amount ?? p.amount } : p))
    if (amount) {
      setSteps(prev => prev.map((s, i) => i === index ? { ...s, paymentAmount: amount } : s))
    }
  }

  function reset() {
    abortRef.current?.abort()
    setRunning(false)
    setFeed([])
    setStrategy('')
    setSteps(INITIAL_STEPS)
    setPayments(INITIAL_PAYMENTS)
    setIsComplete(false)
    setSessionId(null)
  }

  async function handleSubmit() {
    if (running || strategy.trim().length < 10) return
    // Clear previous session data so analysis page starts fresh
    try { sessionStorage.removeItem('axiom-session') } catch { }
    setRunning(true)
    setFeed([])
    setSteps(INITIAL_STEPS)
    setPayments(INITIAL_PAYMENTS)
    setIsComplete(false)

    const sid = `session-${Date.now()}`
    setSessionId(sid)

    abortRef.current = new AbortController()
    const amounts: string[] = []
    let finished = false

    try {
      const res = await fetch('/api/stream', {
        method: 'POST',
        body: JSON.stringify({ strategy }),
        headers: { 'Content-Type': 'application/json', ...adminHeaders() },
        signal: abortRef.current.signal,
      })

      if (!res.ok || !res.body) throw new Error((await res.json().catch(() => null))?.error ?? `HTTP ${res.status}`)

      const reader = res.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        buffer += decoder.decode(value, { stream: true })
        const parts = buffer.split('\n\n')
        buffer = parts.pop() ?? ''

        for (const part of parts) {
          const line = part.replace(/^data:\s*/, '').trim()
          if (!line) continue

          try {
            const event = JSON.parse(line)

            if (event.type === 'log') {
              const phase = tagToPhase(event.tag ?? 'orchestrator')
              const msg: string = event.message ?? ''

              // Step and payment progress, from the exact log lines of the orchestrator
              const paying = msg.match(/Paying (\S+) (\$[\d.]+)/)
              if (paying) {
                const i = AGENT_STEPS.indexOf(paying[1])
                if (i >= 0) { updateStep(INITIAL_STEPS[i].id, 'running'); amounts[i] = paying[2] }
              }
              const paid = AGENT_STEPS.indexOf(msg.match(/Paid (\S+),/)?.[1] ?? '')
              if (paid >= 0) sendPayment(paid, amounts[paid])
              if (msg.includes('[Research] Recommendation:')) updateStep('research', 'done')
              if (msg.includes('[Risk Guard] Decision:')) updateStep('risk-guard', msg.includes('APPROVED') ? 'done' : 'failed')

              // Details for the Analysis page
              const stored = JSON.parse(sessionStorage.getItem('axiom-session') ?? '{}')
              const pick = (key: string, re: RegExp) => { const m = msg.match(re)?.[1]; if (m) stored[key] = m }
              pick('ethPrice', /ETH price (\$[\d.]+)/)
              pick('tvl', /Uniswap liquidity (\$[\d.]+B)/)
              pick('recommendation', /Recommendation: (.+)/)
              pick('riskDecision', /Risk Guard\] (Decision: .+)/)
              pick('exposure', /([\d.]+%) in USDC/)
              pick('pool', /USDC \(([\d.]+% pool)\)/)
              stored.strategy = strategy
              stored.sessionId = sid
              const { txHash, ogTxHash, keeperHubId } = event
              if (txHash) stored.txHash = txHash
              if (ogTxHash) stored.ogTxHash = ogTxHash
              if (keeperHubId) stored.keeperHubId = keeperHubId
              sessionStorage.setItem('axiom-session', JSON.stringify(stored))

              addEntry({
                phase,
                message: msg,
                txHash,
                ogTxHash,
                keeperHubId,
                isError: false,
                isHighlight: /Recommendation:|Decision:|Swap confirmed|REVIEW:|Session EXECUTED/.test(msg),
              })

            } else if (event.type === 'done') {
              const executed = event.status === 'executed'
              finished = true
              setSteps(prev => prev.map(s =>
                executed && s.id === 'executor' ? { ...s, status: 'done' }
                  : !executed && s.status === 'running' ? { ...s, status: 'failed' } : s))

              // History holds the real outcome: executed, rejected, blocked or failed
              try {
                const data = JSON.parse(sessionStorage.getItem('axiom-session') ?? '{}')
                Object.assign(data, { strategy, sessionId: sid, status: event.status, reason: event.reason, txHash: event.txHash })
                sessionStorage.setItem('axiom-session', JSON.stringify(data))
                const record = {
                  strategy, txHash: event.txHash, ogTxHash: data.ogTxHash, keeperHubId: data.keeperHubId,
                  outcome: event.status, reason: event.reason, timestamp: Date.now(), sessionId: event.sessionId,
                }
                const existing = JSON.parse(localStorage.getItem('axiom-trade-history') ?? '[]')
                localStorage.setItem('axiom-trade-history', JSON.stringify([record, ...existing].slice(0, 50)))
              } catch { /* storage unavailable */ }

              setRunning(false)
              setIsComplete(true)
            } else if (event.type === 'status') {
              addEntry({ phase: 'orchestrator', message: event.message })
            }
          } catch {
            // malformed SSE — skip
          }
        }
      }
      if (!finished) throw new Error('The connection closed early. The trade may still be running, so check the server log.')
    } catch (e: any) {
      if (e.name !== 'AbortError') {
        addEntry({ phase: 'system', message: `ERROR: ${e.message}`, isError: true })
      }
      setRunning(false)
    }
  }

  const lineCount = strategy.split('\n').length

  return (
    <div className="terminal-page" style={{
      paddingTop: 64,
      display: 'flex', flexDirection: 'column',
      background: 'var(--bg)',
    }}>
      {/* ── Header bar ──────────────────────────────────────────────── */}
      <div style={{
        background: 'white',
        borderBottom: '1px solid var(--border)',
        padding: '0 24px',
        height: 44,
        display: 'flex', alignItems: 'center', justifyContent: 'space-between',
        flexShrink: 0,
      }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--fg)', letterSpacing: '0.12em', textTransform: 'uppercase' }}>
            Axiom Terminal
          </span>
          <span style={{ width: 1, height: 14, background: 'var(--border-md)' }} />
          <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--fg-3)' }}>
            Base Sepolia · 84532
          </span>
          <span style={{ width: 1, height: 14, background: 'var(--border-md)' }} />
          {REPUTATION_LEDGER_ADDRESS && <a
            href={`https://sepolia.basescan.org/address/${REPUTATION_LEDGER_ADDRESS}`}
            target="_blank" rel="noreferrer"
            className="tx-link terminal-address"
            style={{ fontSize: '0.65rem' }}
          >
            Ledger {REPUTATION_LEDGER_ADDRESS}
          </a>}
        </div>
        <button
          onClick={reset}
          style={{
            background: 'transparent', border: '1px solid var(--border-md)', cursor: 'pointer',
            display: 'flex', alignItems: 'center', gap: 5,
            fontFamily: 'var(--font-sans)', fontSize: '0.75rem',
            color: 'var(--fg-2)', padding: '4px 10px', borderRadius: 'var(--radius-md)',
          }}
        >
          <ArrowCounterClockwise size={12} /> Reset
        </button>
      </div>

      {/* ── 3-panel layout ──────────────────────────────────────────── */}
      <div className="terminal-grid" style={{
        flex: 1,
        display: 'grid',
        background: 'var(--bg)',
      }}>

        {/* ── Panel 1: Strategy Input ──────────────────────────────── */}
        <div style={{
          borderRight: '1px solid var(--border)',
          display: 'flex', flexDirection: 'column',
          overflow: 'hidden',
          padding: '14px',
          gap: 10,
        }}>
          <div style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--fg-3)' }}>Strategy</div>

          {/* Textarea */}
          <div style={{
            flex: 1, display: 'flex', overflow: 'hidden',
            background: 'white',
            border: '1px solid var(--border-md)',
            borderRadius: 'var(--radius-md)',
          }}>
            {/* Line numbers */}
            <div style={{
              padding: '14px 8px', background: 'rgba(0,0,0,0.02)',
              borderRight: '1px solid var(--border)',
              minWidth: 32, userSelect: 'none', textAlign: 'right',
            }}>
              {Array.from({ length: Math.max(lineCount, 10) }, (_, i) => (
                <div key={i} style={{ fontFamily: 'var(--font-mono)', fontSize: '0.65rem', color: 'var(--fg-4)', lineHeight: 1.7 }}>
                  {i + 1}
                </div>
              ))}
            </div>
            <textarea
              id="strategy-editor"
              value={strategy}
              onChange={e => setStrategy(e.target.value)}
              spellCheck={false}
              autoCorrect="off"
              autoCapitalize="off"
              autoComplete="off"
              translate="no"
              data-gramm="false"
              data-gramm_editor="false"
              data-enable-grammarly="false"
              suppressHydrationWarning
              placeholder={`Swap 0.002 ETH to USDC\nif the price is stable.`}
              style={{
                flex: 1, background: 'transparent', border: 'none', outline: 'none',
                resize: 'none', padding: '14px 12px',
                fontFamily: 'var(--font-mono)', fontSize: '0.78rem',
                color: 'var(--fg)', lineHeight: 1.7,
              }}
            />
          </div>

          {/* Char count */}
          <div style={{ textAlign: 'right' }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--fg-4)' }}>{strategy.length} chars</span>
          </div>

          <AdminToken />

          {/* Execute button — stable single-child structure, CSS drives the state */}
          <button
            id="execute-btn"
            onClick={handleSubmit}
            disabled={running || strategy.trim().length < 10}
            className="btn btn-dark"
            style={{
              width: '100%', justifyContent: 'center',
              opacity: strategy.trim().length < 10 ? 0.45 : 1,
              cursor: running || strategy.trim().length < 10 ? 'not-allowed' : 'pointer',
            }}
          >
            <span
              translate="no"
              data-gramm="false"
              suppressHydrationWarning
              style={{ display: 'flex', alignItems: 'center', gap: 6 }}
            >
              {running ? '↻ Processing…' : 'Execute'}
            </span>
          </button>
        </div>

        {/* ── Panel 2: Pipeline Status ─────────────────────────────── */}
        <div style={{
          borderRight: '1px solid var(--border)',
          overflow: 'hidden',
          display: 'flex',
          flexDirection: 'column',
          background: 'white',
        }}>
          <div style={{
            padding: '10px 14px', borderBottom: '1px solid var(--border)',
            flexShrink: 0,
          }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--fg-3)' }}>Pipeline</span>
          </div>
          <div style={{ flex: 1, overflow: 'hidden' }}>
            <PipelineStatus
              steps={steps}
              payments={payments}
              isComplete={isComplete}
              sessionId={sessionId ?? undefined}
              onViewAnalysis={() => {
                const data = sessionStorage.getItem('axiom-session')
                if (data) router.push('/analysis')
              }}
            />
          </div>
        </div>

        {/* ── Panel 3: Output Feed ─────────────────────────────────── */}
        <div style={{ display: 'flex', flexDirection: 'column', overflow: 'hidden' }}>
          <div style={{
            padding: '10px 14px', borderBottom: '1px solid var(--border)',
            display: 'flex', alignItems: 'center', justifyContent: 'space-between',
            flexShrink: 0, background: 'white',
          }}>
            <span style={{ fontFamily: 'var(--font-mono)', fontSize: '0.6rem', letterSpacing: '0.12em', textTransform: 'uppercase', color: 'var(--fg-3)' }}>Output</span>
            <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
              {/* FIX: always rendered, CSS-driven visibility — no conditional mount */}
              <span
                translate="no"
                data-gramm="false"
                suppressHydrationWarning
                style={{
                  fontFamily: 'var(--font-mono)', fontSize: '0.6rem', color: 'var(--green)',
                  visibility: running ? 'visible' : 'hidden',
                  width: running ? undefined : 0,
                  overflow: 'hidden',
                  display: 'inline-block',
                }}
              >
                streaming
              </span>
              <span className={`status-dot ${running ? 'running' : isComplete ? 'done' : 'pending'}`} />
            </div>
          </div>
          <OutputFeed entries={feed} running={running} />
        </div>
      </div>
    </div>
  )
}
