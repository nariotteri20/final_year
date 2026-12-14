import { NextRequest, NextResponse } from 'next/server'
import { main as runOrchestrator } from '@/agents/orchestrator/index'
import { requireAdmin } from '@/agents/security/admin-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req)
  if (denied) return denied

  const { strategy } = await req.json().catch(() => ({}))
  if (typeof strategy !== 'string' || strategy.trim().length < 5 || strategy.length > 2000) {
    return NextResponse.json({ error: 'Strategy must be 5 to 2000 characters' }, { status: 400 })
  }
  const logs: string[] = []
  const result = await runOrchestrator(strategy, (msg) => logs.push(msg))
  // `success` is true only when a swap was confirmed on-chain
  return NextResponse.json({ success: result.status === 'executed', ...result, logs }, { status: result.status === 'failed' ? 500 : 200 })
}
