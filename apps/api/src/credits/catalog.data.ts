/**
 * The billing catalogs, as plain data (checked by CatalogSchema in catalog.ts). To change prices,
 * append a new catalog with a new version; never edit one that has been sold under.
 *
 * CA to confirm: the GST rate (18%) on these services.
 */

export const CATALOGS: readonly unknown[] = [
  {
    version: '2026-12-15.memberships',
    gstRateBp: 1800,
    membership: {
      policy: 'prepaid_term',
      cycleDays: 30,
      plans: [
        { id: 'starter', label: 'Starter', minutesPerCycle: 500, monthlyPaise: 200_000 },
        { id: 'growth', label: 'Growth', minutesPerCycle: 2_000, monthlyPaise: 720_000 },
        { id: 'scale', label: 'Scale', minutesPerCycle: 5_000, monthlyPaise: 1_750_000 },
        { id: 'scale_10k', label: 'Scale 10,000', minutesPerCycle: 10_000, monthlyPaise: 3_500_000, flag: 'CREDITS_BIG_PACK_ENABLED' },
      ],
      terms: [
        { months: 1, discountBp: 0, pauseDays: 0 },
        { months: 3, discountBp: 0, pauseDays: 10 },
        { months: 6, discountBp: 500, pauseDays: 20 },
        { months: 12, discountBp: 700, pauseDays: 45 },
      ],
      floorPerMinutePaise: 325,
      renewalReminderDays: [7, 1],
    },
    extraMinutes: { perMinutePaise: 400, minPaise: 100_000 },
    entitlements: {
      trial: { priority: 0, validity: { days: 30 } },
      goodwill: { priority: 1, validity: { days: 90 } },
      cycle: { priority: 2, validity: { cycle: true } },
      extra: { priority: 3, validity: { cycle: true } },
    },
    trial: { signupMinutes: 15, firstCallMinutes: 15 },
    freeTestSeconds: 600,
    lowShare: 0.2,
    rating: {
      hiring: { unit: 'connected_second', unitsPerMinute: 60, roundUpTo: 1, freeAtOrUnder: 10, chargedOutcomes: ['connected'], premiumBp: 15000 },
      reception: { unit: 'connected_second', unitsPerMinute: 60, roundUpTo: 1, freeAtOrUnder: 10, chargedOutcomes: ['connected'], premiumBp: 15000 },
    },
  },
];
