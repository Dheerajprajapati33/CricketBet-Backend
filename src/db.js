import mongoose from 'mongoose'
import { config } from './config.js'

export async function connectDb(uri = config.mongoUri) {
  mongoose.set('strictQuery', true)
  await mongoose.connect(uri, { serverSelectionTimeoutMS: 10_000 })
  const hello = await mongoose.connection.db.admin().command({ hello: 1 })
  if (!hello.setName && hello.msg !== 'isdbgrid') {
    throw new Error('MongoDB must run as a replica set because bets use transactions. See README, step 2.')
  }
  // Unique indexes bante hi server requests lena shuru kare
  await Promise.all(Object.values(mongoose.models).map((m) => m.init()))
}
