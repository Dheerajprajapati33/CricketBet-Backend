import dotenv from 'dotenv'

dotenv.config({ quiet: true })
const e = process.env

export const config = {
  port: Number(e.PORT) || 5000,
  mongoUri: e.MONGODB_URI,
  jwtSecret: e.JWT_SECRET || '',
  jwtDays: Number(e.JWT_DAYS) || 7,
  adminKey: e.ADMIN_KEY || '',
  corsOrigins: (e.CORS_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean),
  signupCoins: Number(e.SIGNUP_COINS ?? 0),
  demoCoins: 100000,
  demoHours: 24,
  demoFeed: e.DEMO_FEED === 'true',
  trustProxy: Number(e.TRUST_PROXY) || 0,
  defaultButtons: [100, 500, 1000, 2000, 5000, 10000, 15000, 25000],
}

export function checkConfig() {
  const bad = []
  if (!config.mongoUri) bad.push('MONGODB_URI is missing')
  if (config.jwtSecret.length < 32) bad.push('JWT_SECRET must be at least 32 characters')
  if (config.adminKey && config.adminKey.length < 32) bad.push('ADMIN_KEY must be at least 32 characters')
  if (!Number.isFinite(config.signupCoins) || config.signupCoins < 0) bad.push('SIGNUP_COINS must be 0 or more')
  if (bad.length) throw new Error(`Check your .env file:\n- ${bad.join('\n- ')}`)
}
