/**
 * Sample dashboard figures taken from the Stitch reference screens.
 * Amounts are integer paise. Replaced by real queries in Phase 2 (Collections).
 */
/** Lakh rupees → integer paise (rounded so decimals like 62.4 stay exact). */
const lakh = (n: number) => Math.round(n * 1_00_000_00);

export const todaySample = {
  totalOutstanding: lakh(62.4),
  activeCustomers: 186,
  overdue: lakh(18.6),
  overdueChange: -lakh(2.1),
  overdueInvoices: 42,
  overdueAccounts: 19,
  collectedThisMonth: lakh(21.3),
  monthTarget: lakh(28),
  dsoDays: 54,
  dsoPreviousDays: 58,
  ageing: [
    { key: "notDue", label: null, amount: lakh(43.8), color: "bg-info" },
    { key: "0-30", label: "0–30d", amount: lakh(7.4), color: "bg-success" },
    { key: "31-60", label: "31–60d", amount: lakh(5.1), color: "bg-warning" },
    { key: "61-90", label: "61–90d", amount: lakh(3.8), color: "bg-kesarix-orange" },
    { key: "90+", label: "90+d", amount: lakh(2.3), color: "bg-danger" },
  ],
  topOverdue: [
    { name: "Patel Chemicals, Ankleshwar", note: "Read ✓✓ · Promise 18-12-2026", amount: 4_25_000_00, days: 67 },
    { name: "Shree Ganesh Polymers, Vapi", note: "Called 10-12-2026", amount: 3_80_000_00, days: 52 },
    { name: "Mehta Industrial Traders, Bharuch", note: "Reminder sent", amount: 2_95_000_00, days: 48 },
  ],
  promisesToday: [
    { name: "Navrang Dyes, Vatva", note: "NEFT promised by 5:00 PM", amount: 1_45_000_00 },
    { name: "Ambica Solvents, Panoli", note: "UPI link opened 11:20 AM", amount: 1_10_000_00 },
    { name: "Kiran Packaging, Changodar", note: "Cheque pickup scheduled", amount: 90_000_00 },
  ],
  msmeAlerts: [
    { name: "Patel Chemicals, Ankleshwar", deadline: "2026-12-16", amount: 2_40_000_00 },
    { name: "Shree Ganesh Polymers, Vapi", deadline: "2026-12-19", amount: 1_95_000_00 },
    { name: "Bharuch Resins Pvt. Ltd.", deadline: "2026-12-22", amount: 2_45_000_00 },
  ],
};
