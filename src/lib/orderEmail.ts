// Mailet till leverantören för en order: ämne, kopians ämne och text. Samma funktion används av
// Order-knappen på kortet (OrderCard) och av det automatiska utskicket på servern (fas 4, via
// api/_lib/orderFlow.gen.js), så att texten aldrig skiljer sig åt.
//
// Reglerna per leverantör följer med: Kho slår ihop butiker (vendorMerge.js) och Easy Asia delar
// ut Letsgrabs varor (vendors.split_rules, vendorSplit.js).

import { formatSplitText, type SplitRule } from './vendorSplit'
import { sendLocationName } from './vendorMerge'

export interface EmailItem {
  id: string
  product_id?: string
  quantity: number
  vendor_override?: string | null
  unit_override?: string | null
  notify_excluded?: boolean | null
  product?: {
    name?: string | null
    vendor?: string | null
    vendor_name?: string | null
    unit?: string | null
    tingstad_id?: string | null
    tingstad_alt_id?: string | null
  } | null
}

export interface EmailVendor {
  split_rules?: SplitRule[] | null
  hide_unit?: boolean | null
}

/** Kortet har egna, osparade val (flyttad vara, annan enhet, struken rad). Utan dem gäller databasen. */
export interface EmailOverrides<T extends EmailItem> {
  vendorOf?: (item: T) => string
  unitOf?: (item: T) => string
  excluded?: (item: T) => boolean
}

export interface OrderEmail {
  subject: string
  /** Ämnet på kopian till oss: leverantören och, om Kho slagit ihop butiken, den riktiga butiken */
  bccSubject: string
  body: string
  /** Antal rader i mailet (0 = inget att skicka) */
  lines: number
}

export function orderEmail<T extends EmailItem>(
  locationName: string,
  vendorName: string,
  items: T[],
  vendor: EmailVendor | null | undefined,
  overrides: EmailOverrides<T> = {},
): OrderEmail {
  const vendorOf = overrides.vendorOf ?? ((i: T) => i.vendor_override ?? i.product?.vendor ?? '—')
  const unitOf = overrides.unitOf ?? ((i: T) => i.unit_override ?? i.product?.unit ?? '')
  const excluded = overrides.excluded ?? ((i: T) => !!i.notify_excluded)

  const sendLocation = sendLocationName(vendorName, locationName)
  const lines = items.filter(i => vendorOf(i) === vendorName && !excluded(i))
  const hideUnit = vendor?.hide_unit ?? false
  const isTingstad = vendorName.toLowerCase().includes('tingstad')
  const body = formatSplitText(vendor?.split_rules, sendLocation, lines, i => {
    const unit = hideUnit ? '' : ` ${unitOf(i)}`
    const name = i.product?.vendor_name ?? i.product?.name ?? '?'
    const artnr = i.product?.tingstad_id || i.product?.tingstad_alt_id
    const prefix = isTingstad && artnr ? `${artnr} — ` : ''
    return `${prefix}${name}: ${i.quantity}${unit}`
  })
  return {
    subject: `Order – ${sendLocation}`,
    bccSubject: `Order ${vendorName} – ${sendLocation}${sendLocation !== locationName ? ` (${locationName})` : ''}`,
    body,
    lines: lines.length,
  }
}
