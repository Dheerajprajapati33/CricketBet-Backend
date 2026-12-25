import http from 'node:http'
import mongoose from 'mongoose'
import { createApp } from './app.js'
import { checkConfig, config } from './config.js'
import { connectDb } from './db.js'
import { startSweeper } from './services/betting.js'
import { startDemoFeed } from './services/demoFeed.js'
import { attachLive } from './services/live.js'

try {
  checkConfig()
  await connectDb()
} catch (err) {
  console.error(err.message)
  process.exit(1)
}

const server = http.createServer(createApp())
const stops = [attachLive(server), startSweeper()]
if (config.demoFeed) stops.push(startDemoFeed())
server.on('error', (err) => { console.error(err.message); process.exit(1) })
server.listen(config.port, () => console.log(`API: http://localhost:${config.port}/api/v1`))

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    stops.forEach((stop) => stop())
    server.close(async () => { await mongoose.disconnect(); process.exit(0) })
    setTimeout(() => process.exit(1), 10_000).unref()
  })
}
