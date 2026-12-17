import { describe, it, expect } from 'vitest'
import { STAFF_TEXT, type StaffText } from '../staffText'
import { NO_ORDER_BUTTON_VENDOR, reminderText } from '../orderFlow'

// Samma exempel till alla texter som tar värden: listor får en lista, resten text eller tal
const LISTS = new Set(['reminderMissing', 'isOrdered', 'goodsRemoved'])
const render = (t: StaffText, key: keyof StaffText): string => {
  const value = t[key] as unknown
  if (typeof value !== 'function') return value as string
  return LISTS.has(key) ? value(['Kho', 'FDC']) : value(3, 5, 7)
}

describe('personalsidans texter', () => {
  const keys = Object.keys(STAFF_TEXT.sv) as (keyof StaffText)[]

  it('finns på båda språken, utan tomma texter eller trasig fetstil', () => {
    expect(Object.keys(STAFF_TEXT.vi).sort()).toEqual([...keys].sort())
    for (const t of Object.values(STAFF_TEXT)) {
      for (const key of keys) {
        const text = render(t, key)
        expect(text.trim(), key).not.toBe('')
        expect(text, key).not.toMatch(/undefined|\[object/)
        expect(text.split('**').length % 2, key).toBe(1)
      }
    }
  })

  it('är översatta: bara det som ska vara lika är lika', () => {
    expect(keys.filter(k => render(STAFF_TEXT.sv, k) === render(STAFF_TEXT.vi, k))).toEqual([])
  })

  it('böjer svenska rätt och räknar upp leverantörer', () => {
    expect(STAFF_TEXT.sv.review(1)).toBe('Granska 1 vara')
    expect(STAFF_TEXT.sv.review(5)).toBe('Granska 5 varor')
    expect(STAFF_TEXT.sv.isOrdered(['Kho', 'FDC', 'Nassim'])).toBe('Kho, FDC och Nassim är beställt')
    expect(STAFF_TEXT.vi.isOrdered(['Kho', 'FDC'])).toBe('Đã đặt Kho và FDC')
  })

  it('knappen heter det som påminnelsen säger att man ska trycka på, på båda språken', () => {
    for (const language of ['sv', 'vi'] as const) {
      const text = reminderText({ kind: 'remind', vendors: [NO_ORDER_BUTTON_VENDOR], recipient: 'Linh', locationName: 'Woso Emporia', language, deadline: null, texts: { sv: null, vi: null } })
      const button = text.match(/"([^"]+)"/)![1]
      expect(STAFF_TEXT[language].noOrderButton(NO_ORDER_BUTTON_VENDOR)).toContain(button)
    }
  })
})
