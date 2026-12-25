import { z } from 'zod'

// Report filters ke dates IST din ke hisaab se
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use YYYY-MM-DD')
  .refine((s) => { const d = new Date(s + 'T00:00:00Z'); return !Number.isNaN(+d) && d.toISOString().startsWith(s) }, 'Not a real date')

export const reportQuery = {
  fromDate: day.optional(),
  toDate: day.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
}

export function dateFilter(field, { fromDate, toDate }) {
  const range = {}
  if (fromDate) range.$gte = new Date(`${fromDate}T00:00:00.000+05:30`)
  if (toDate) range.$lte = new Date(`${toDate}T23:59:59.999+05:30`)
  return Object.keys(range).length ? { [field]: range } : {}
}
