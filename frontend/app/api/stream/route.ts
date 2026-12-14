import { NextRequest } from 'next/server'
import { main as runOrchestrator } from '@/agents/orchestrator/index'
import { requireAdmin } from '@/agents/security/admin-auth'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

const TAGS: Record<string, string> = {
  Research: 'research', 'Risk Guard': 'risk-guard', Executor: 'executor', KeeperHub: 'executor',
  Payment: 'payment', Security: 'security',
}

export async function POST(req: NextRequest) {
  const denied = requireAdmin(req)
  if (denied) return denied

  const { strategy } = await req.json().catch(() => ({}))
  if (typeof strategy !== 'string' || strategy.trim().length < 5 || strategy.length > 2000) {
    return Response.json({ error: 'Strategy must be 5 to 2000 characters' }, { status: 400 })
  }

  const encoder = new TextEncoder()
  const stream = new ReadableStream({
    async start(controller) {
      const send = (data: object) => {
        // The browser may have closed the page. The session still runs to its end.
        try { controller.enqueue(encoder.encode(`data: ${JSON.stringify(data)}\n\n`)) } catch { }
      }
      send({ type: 'status', message: 'Starting the agent pipeline…' })

      const result = await runOrchestrator(strategy, (line) => {
        send({
          type: 'log',
          tag: TAGS[line.match(/^\[([^\]]+)\]/)?.[1] ?? ''] ?? 'orchestrator',
          message: line,
          // Only full explorer links become links in the UI
          txHash: line.match(/sepolia\.basescan\.org\/tx\/(0x[a-fA-F0-9]{64})/)?.[1],
          ogTxHash: line.match(/chainscan-galileo\.0g\.ai\/tx\/(0x[a-fA-F0-9]{64})/)?.[1],
          keeperHubId: line.match(/keeperhub\.com\/workflows\/([a-zA-Z0-9_-]+)/)?.[1],
        })
      })
      send({ type: 'done', ...result })
      try { controller.close() } catch { }
    },
  })

  return new Response(stream, {
    headers: { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache', Connection: 'keep-alive' },
  })
}
