import { NextResponse } from 'next/server'
import { Contract, formatEther, formatUnits, id } from 'ethers'
import { readPortfolio } from '@/agents/shared/portfolio'
import { baseProvider } from '@/agents/shared/uniswap-client'
import { REPUTATION_LEDGER_ABI } from '@/lib/contracts'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

// The executor's real balances and its recorded trades, all read from Base Sepolia.
export async function GET() {
  const ledgerAddress = process.env.REPUTATION_LEDGER_ADDRESS
  const missing = ['RPC_URL', 'REPUTATION_LEDGER_ADDRESS', 'EXECUTOR_WALLET'].filter((n) => !process.env[n])
  if (missing.length) return NextResponse.json({ configured: false, missing })

  try {
    const ledger = new Contract(ledgerAddress!, REPUTATION_LEDGER_ABI, await baseProvider())
    const agent = id('executor-001')
    const [p, rep, hashes] = await Promise.all([readPortfolio(), ledger.getReputation(agent), ledger.getAgentHistory(agent)])
    const trades = await Promise.all([...hashes].slice(-10).reverse().map(async (hash: string) => {
      const d = await ledger.getDecision(hash)
      return {
        hash,
        confidence: Number(d.confidence),
        time: Number(d.timestamp) * 1000,
        status: !d.outcomeRecorded ? 'no outcome' : d.wasCorrect ? 'filled' : 'failed',
        vsQuoteBps: d.outcomeRecorded ? Number(d.pnlDeltaBps) : null,
      }
    }))
    return NextResponse.json({
      configured: true,
      ledgerAddress,
      wallet: p.wallet,
      eth: formatEther(p.ethWei),
      usdc: formatUnits(p.usdcUnits, 6),
      exposurePct: p.exposurePct,
      totalTrades: Number(rep.totalDecisions),
      filledPct: Number(rep.accuracyBps) / 100,
      trades,
    })
  } catch (e: any) {
    console.error('[API/Portfolio]', e)
    return NextResponse.json({ error: e.shortMessage ?? e.message }, { status: 502 })
  }
}
