import { describe, it, expect } from 'vitest'
import { hasLocationMerge, sendLocationName, VENDOR_LOCATION_MERGE } from '../vendorMerge'
import { formatSplitText, type SplitRule } from '../vendorSplit'

describe('sendLocationName', () => {
  it('Kho: Lets Grab skickas som Woso Triangeln och Izakai Emporia som Woso Emporia', () => {
    expect(sendLocationName('Kho', 'Lets Grab')).toBe('Woso Triangeln')
    expect(sendLocationName('Kho', 'Izakai Emporia')).toBe('Woso Emporia')
  })

  it('lämnar Kho:s övriga butiker som de är', () => {
    expect(sendLocationName('Kho', 'Woso Triangeln')).toBe('Woso Triangeln')
    expect(sendLocationName('Kho', 'Chao')).toBe('Chao')
  })

  it('matchar leverantör och butik oavsett skiftläge och mellanslag', () => {
    expect(sendLocationName(' KHO ', 'lets grab')).toBe('Woso Triangeln')
  })

  it('lämnar andra leverantörer orörda', () => {
    expect(sendLocationName('Easy Asia', 'Lets Grab')).toBe('Lets Grab')
    expect(sendLocationName('Gården Malmö', 'Izakai Emporia')).toBe('Izakai Emporia')
  })

  it('tar egna regler', () => {
    expect(sendLocationName('FDC', 'Chao', { fdc: { chao: 'Gustav' } })).toBe('Gustav')
  })
})

describe('hasLocationMerge', () => {
  it('bara leverantörer med regler', () => {
    expect(hasLocationMerge('Kho')).toBe(true)
    expect(hasLocationMerge('Easy Asia')).toBe(false)
    expect(Object.keys(VENDOR_LOCATION_MERGE)).toEqual(['kho'])
  })
})

// Så bygger ordercardet sin text: sammanslagning först, sedan leverantörens delningsregler
describe('ordercardets text till leverantören', () => {
  const fmt = (l: { name: string; quantity: number }) => `${l.name}: ${l.quantity}`
  const card = (vendor: string, location: string, lines: { product_id: string; name: string; quantity: number }[], rules: SplitRule[] | null = null) =>
    formatSplitText(rules, sendLocationName(vendor, location), lines, fmt)

  it('Kho-order från Lets Grab får rubriken Woso Triangeln', () => {
    expect(card('Kho', 'Lets Grab', [{ product_id: 'p1', name: 'Tofu', quantity: 2 }]))
      .toBe('Woso Triangeln\n\nTofu: 2')
  })

  it('Easy Asia-order från Woso Triangeln delas fortfarande ut till Letsgrab', () => {
    const rules = [{ location: 'Woso Triangeln', label: 'Letsgrab', items: [{ product_id: 'lac', share: 1 }] }]
    expect(card('Easy Asia', 'Woso Triangeln', [
      { product_id: 'lac', name: 'Lac', quantity: 2 },
      { product_id: 'ris', name: 'Ris', quantity: 1 },
    ], rules)).toBe('Letsgrab\nLac: 2\n\nWoso Triangeln\nRis: 1')
  })

  it('Easy Asia-order från Lets Grab behåller sitt eget namn', () => {
    expect(card('Easy Asia', 'Lets Grab', [{ product_id: 'lac', name: 'Lac', quantity: 1 }]))
      .toBe('Lets Grab\n\nLac: 1')
  })
})
