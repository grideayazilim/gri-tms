import { describe, it, expect } from 'vitest'
import { createRequire } from 'node:module'

/* src/utils/excel/listSheet.ts xlsx-populate'in iç alanlarını (_rows, _cells,
   _styleId, _mergeCells, _dataValidations, _node) kullanıyor; bunlar
   src/types/xlsx-populate.d.ts'te belgelendi ve 1.21.0 için doğrulandı.
   Kütüphane güncellenirse bu test kırılır: iç alanlar yeniden doğrulanmadan
   sürüm yükseltilmemeli. */
describe('xlsx-populate sürümü', () => {
  it('iç alanları doğrulanmış sürüm (1.21.0) kullanılıyor', () => {
    const require = createRequire(import.meta.url)
    const pkg = require('xlsx-populate/package.json') as { version: string }
    expect(pkg.version).toBe('1.21.0')
  })
})
