// Match page ke liye WebSocket: /ws/cricket/matches/:matchId
import { WebSocketServer } from 'ws'
import { Match } from '../models/cricket.js'
import { detailView } from '../utils/views.js'

const rooms = new Map()

export function publish(matchId, type, data) {
  const room = rooms.get(matchId)
  if (!room) return
  const message = JSON.stringify({ type, matchId, data, at: new Date().toISOString() })
  for (const ws of room) if (ws.readyState === ws.OPEN) ws.send(message)
}

export function attachLive(server) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 })

  server.on('upgrade', async (req, socket, head) => {
    socket.on('error', () => socket.destroy())
    const matchId = /^\/ws\/cricket\/matches\/([\w-]{1,64})\/?(?:\?.*)?$/.exec(req.url)?.[1]
    try {
      const match = matchId && (await Match.findOne({ matchId }).lean())
      if (!match) return socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n')
      wss.handleUpgrade(req, socket, head, (ws) => {
        if (!rooms.has(matchId)) rooms.set(matchId, new Set())
        rooms.get(matchId).add(ws)
        ws.alive = true
        ws.on('pong', () => { ws.alive = true })
        ws.on('error', () => ws.terminate())
        ws.on('close', () => {
          const room = rooms.get(matchId)
          room?.delete(ws)
          if (!room?.size) rooms.delete(matchId)
        })
        // Judte hi poora current data, taaki reconnect par kuch chhoote nahi
        ws.send(JSON.stringify({ type: 'snapshot', matchId, data: detailView(match), at: new Date().toISOString() }))
      })
    } catch (err) {
      console.error(err)
      socket.destroy()
    }
  })

  const beat = setInterval(() => {
    for (const ws of wss.clients) {
      if (!ws.alive) { ws.terminate(); continue }
      ws.alive = false
      ws.ping()
    }
  }, 30_000)

  return () => {
    clearInterval(beat)
    for (const ws of wss.clients) ws.terminate()
    wss.close()
  }
}
