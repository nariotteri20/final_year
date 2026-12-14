import { NextRequest, NextResponse } from 'next/server'
import { requireAdmin } from '@/agents/security/admin-auth'
import { write0GKV } from '@/agents/shared/zero-g-client'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req)
  if (denied) return denied

  const { agentId, name, agentType, specializations, address, txHash } = await req.json()
  if (!agentId || !name || !agentType || !address || !txHash) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 })
  }
  try {
    const { txHash: kvTxHash, nodeUrl } = await write0GKV({
      key: `agent:profile:${agentId}`,
      value: { name, agentType, specializations: specializations ?? [], address, registeredAt: Date.now(), txHash, agentId },
    })
    return NextResponse.json({ success: true, kvTxHash, nodeUrl })
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 })
  }
}
