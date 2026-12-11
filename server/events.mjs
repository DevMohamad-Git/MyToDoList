/**
 * Lightweight Server-Sent Events (SSE) event bus for broadcasting data mutations.
 */
export function createEventBus() {
  const clients = new Set()

  const keepaliveTimer = setInterval(() => {
    for (const res of clients) {
      try {
        res.write(': ping\n\n')
      } catch {
        clients.delete(res)
      }
    }
  }, 25_000)

  if (typeof keepaliveTimer.unref === 'function') {
    keepaliveTimer.unref()
  }

  function handleSubscribe(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    })
    res.write(': connected\n')
    res.write(`event: ready\ndata: ${JSON.stringify({ ok: true })}\n\n`)

    clients.add(res)
    const cleanup = () => {
      clients.delete(res)
    }
    req.on('close', cleanup)
    res.on('close', cleanup)
  }

  function emit(event) {
    if (clients.size === 0) return
    const payload = JSON.stringify({
      ...event,
      timestamp: event.timestamp || new Date().toISOString(),
    })
    const frame = `event: change\ndata: ${payload}\n\n`
    for (const res of clients) {
      try {
        res.write(frame)
      } catch {
        clients.delete(res)
      }
    }
  }

  function closeAll() {
    clearInterval(keepaliveTimer)
    for (const res of clients) {
      try {
        res.end()
      } catch {
        // Ignore end errors on closing sockets
      }
    }
    clients.clear()
  }

  return {
    handleSubscribe,
    emit,
    closeAll,
    get clientCount() {
      return clients.size
    },
  }
}
