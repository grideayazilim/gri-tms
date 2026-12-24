import { describe, it, expect, vi, beforeEach } from 'vitest'
import { timesheetEditorMiddleware } from '../../../src/middlewares/timesheetEditorMiddleware.js'
import { mockReq, mockRes } from '../../helpers/mockRequest.js'
import { makeUser } from '../../helpers/testFactory.js'

beforeEach(() => {
  vi.clearAllMocks()
})

describe('timesheetEditorMiddleware', () => {
  it.each(['ADMIN', 'RESPONSIBLE'] as const)('%s puantaja yazabilir → next()', (role) => {
    const req = mockReq({ user: makeUser({ role }) })
    const next = vi.fn()

    timesheetEditorMiddleware(req, mockRes(), next)

    expect(next).toHaveBeenCalledOnce()
  })

  it('OFFICIAL (Birim Yöneticisi) yazamaz → 403, somut mesaj', () => {
    const req = mockReq({ user: makeUser({ role: 'OFFICIAL' }) })
    const next = vi.fn()

    expect(() => timesheetEditorMiddleware(req, mockRes(), next)).toThrow(expect.objectContaining({
      status: 403,
      message: 'Hesabınız puantaj görüntüleme yetkisine sahiptir; kayıt girişi yapılamaz.',
    }))
    expect(next).not.toHaveBeenCalled()
  })

  it('req.user yok ise 403', () => {
    const next = vi.fn()
    expect(() => timesheetEditorMiddleware(mockReq({ user: undefined }), mockRes(), next))
      .toThrow(expect.objectContaining({ status: 403 }))
    expect(next).not.toHaveBeenCalled()
  })
})
