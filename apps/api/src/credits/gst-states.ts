/**
 * India's GST state and union-territory codes: the first two digits of a GSTIN. They decide the tax
 * on an invoice: CGST + SGST when buyer and seller are in the same state, IGST otherwise.
 *
 * CA to confirm: this list and the place-of-supply rule.
 */

export const GST_STATES: Readonly<Record<string, string>> = {
  '01': 'Jammu and Kashmir',
  '02': 'Himachal Pradesh',
  '03': 'Punjab',
  '04': 'Chandigarh',
  '05': 'Uttarakhand',
  '06': 'Haryana',
  '07': 'Delhi',
  '08': 'Rajasthan',
  '09': 'Uttar Pradesh',
  '10': 'Bihar',
  '11': 'Sikkim',
  '12': 'Arunachal Pradesh',
  '13': 'Nagaland',
  '14': 'Manipur',
  '15': 'Mizoram',
  '16': 'Tripura',
  '17': 'Meghalaya',
  '18': 'Assam',
  '19': 'West Bengal',
  '20': 'Jharkhand',
  '21': 'Odisha',
  '22': 'Chhattisgarh',
  '23': 'Madhya Pradesh',
  '24': 'Gujarat',
  '26': 'Dadra and Nagar Haveli and Daman and Diu',
  '27': 'Maharashtra',
  '29': 'Karnataka',
  '30': 'Goa',
  '31': 'Lakshadweep',
  '32': 'Kerala',
  '33': 'Tamil Nadu',
  '34': 'Puducherry',
  '35': 'Andaman and Nicobar Islands',
  '36': 'Telangana',
  '37': 'Andhra Pradesh',
  '38': 'Ladakh',
};

export const STATE_NAMES: readonly string[] = Object.values(GST_STATES).sort();

const byName = new Map(Object.values(GST_STATES).map((n) => [n.toLowerCase(), n]));

/**
 * The buyer's state for an invoice: from the GSTIN when there is one (its first two digits), else the
 * name picked. A message says what to fix when the two disagree or the name is not a state.
 */
export function buyerStateOf(gstin: string | null | undefined, picked: string | null | undefined): { state: string } | { error: string } {
  const named = picked?.trim() ? byName.get(picked.trim().toLowerCase()) : undefined;
  if (gstin) {
    const fromGstin = GST_STATES[gstin.slice(0, 2)];
    if (!fromGstin) return { error: 'The first two digits of that GSTIN are not a state we know. Check the GSTIN.' };
    if (picked?.trim() && named && named !== fromGstin) {
      return { error: `That GSTIN is registered in ${fromGstin}, not ${named}. Pick ${fromGstin} or check the GSTIN.` };
    }
    return { state: fromGstin };
  }
  if (!named) return { error: 'Pick your state. It decides whether the invoice shows CGST and SGST or IGST.' };
  return { state: named };
}
