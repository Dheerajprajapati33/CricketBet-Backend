export class ApiError extends Error {
  constructor(status, code, message, details) {
    super(message)
    Object.assign(this, { status, code, details })
  }
}
export const notFound = (what) => new ApiError(404, 'NOT_FOUND', `${what} not found`)
export const isDuplicate = (err) => err?.code === 11000
