// Butikssammanslagning per leverantör vid utskick.
// Vissa leverantörer har flera av våra butiker som en och samma kund.
// Kho: Izakai Emporia skickas som Woso Emporia, Lets Grab som Woso Triangeln.
// Ren JS utan beroenden: används både av appen och av api/telegram.js.
// Testas i src/lib/__tests__/vendorMerge.test.ts.
//
// Nycklar är gemener; leverantörs- och butiksnamn matchas skiftlägesokänsligt.

export const VENDOR_LOCATION_MERGE = {
  kho: {
    'izakai emporia': 'Woso Emporia',
    'lets grab': 'Woso Triangeln',
  },
}

const norm = s => (s ?? '').trim().toLowerCase()

// Har leverantören några sammanslagningsregler?
export function hasLocationMerge(vendorName, rulesByVendor = VENDOR_LOCATION_MERGE) {
  return !!rulesByVendor[norm(vendorName)]
}

// Butiksnamnet som leverantören ska se. Utan regel: butikens eget namn.
export function sendLocationName(vendorName, locationName, rulesByVendor = VENDOR_LOCATION_MERGE) {
  return rulesByVendor[norm(vendorName)]?.[norm(locationName)] ?? locationName
}
