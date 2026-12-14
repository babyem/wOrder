// Typer för vendorMerge.js (ren JS så att api/telegram.js kan importera samma kod).

export type LocationMergeRules = Record<string, Record<string, string>>

export const VENDOR_LOCATION_MERGE: LocationMergeRules
export function hasLocationMerge(vendorName: string, rulesByVendor?: LocationMergeRules): boolean
export function sendLocationName(vendorName: string, locationName: string, rulesByVendor?: LocationMergeRules): string
