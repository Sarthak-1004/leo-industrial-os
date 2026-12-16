/** Read models for customers and collections. Money is integer paise; dates are "YYYY-MM-DD". */

export const BUCKETS = ["not_due", "0_30", "31_60", "61_90", "90_plus"] as const;
export type Bucket = (typeof BUCKETS)[number];

export type CollectionsSummary = {
  today: string;
  outstanding: number;
  overdue: number;
  overdueInvoices: number;
  overdueAccounts: number;
  customersWithBalance: number;
  ageing: Record<Bucket, number>;
  collectedToday: number;
  collectedMonth: number;
  provisional: number;
  promisesToday: number;
  brokenPromises: number;
  msmeAtRisk: number;
  dsoDays: number | null;
};

export type ActivityKind = "call" | "visit" | "whatsapp" | "email" | "note" | "promise";
export type ActivityOutcome = "reached" | "no_answer" | "promised" | "disputed" | "will_pay" | "wrong_number" | "other";
export type PromiseStatus = "open" | "kept" | "cancelled" | "broken";

/** `occurredOn` is the calendar date in the tenant's timezone ("YYYY-MM-DD"); `occurredAt` the UTC timestamp. */
export type LastActivity = { kind: ActivityKind; outcome: ActivityOutcome | null; occurredAt: string; occurredOn: string };
export type OpenPromise = { id: string; promisedOn: string; amount: number; broken: boolean };

export type CustomerBalance = {
  id: string;
  name: string;
  code: string | null;
  city: string | null;
  gstin: string | null;
  collectorId: string | null;
  nextActionOn: string | null;
  creditLimit: number | null;
  archived: boolean;
  outstanding: number;
  overdue: number;
  oldestDays: number;
  openInvoices: number;
  overdueInvoices: number;
  ageing: Record<Bucket, number>;
  nextMsmeDeadline: string | null;
  priority: number;
  lastActivity: LastActivity | null;
  openPromise: OpenPromise | null;
};

export type CollectionsView = "all" | "overdue" | "promise_due" | "msme" | "not_contacted" | "mine";

export type Contact = {
  id: string;
  name: string | null;
  designation: string | null;
  phone: string | null;
  email: string | null;
  isPrimary: boolean;
  whatsappOptIn: boolean;
  optedOutAt: string | null;
};

export type Customer = {
  id: string;
  name: string;
  code: string | null;
  gstin: string | null;
  stateCode: string | null;
  city: string | null;
  billingAddress: string | null;
  shippingAddress: string | null;
  paymentTermsDays: number;
  creditLimit: number | null;
  msmeAgreementDays: number | null;
  preferredLocale: "en" | "gu" | "hi";
  collectorId: string | null;
  nextActionOn: string | null;
  notes: string | null;
  source: "manual" | "import" | "tally";
  archived: boolean;
  /** PLAT-08 / QUO-12 (not set in demo data). */
  branchId?: string | null;
  priceListId?: string | null;
};

export type InvoiceStatus = "open" | "part_paid" | "paid" | "cancelled";

export type Invoice = {
  id: string;
  invoiceRef: string;
  invoiceDate: string;
  dueDate: string;
  amount: number;
  paid: number;
  provisional: number;
  balance: number;
  daysOverdue: number;
  status: InvoiceStatus;
  bucket: Bucket;
  msmeDeadline: string | null;
  source: "manual" | "import" | "tally";
};

export type ReceiptMode = "upi" | "neft_rtgs" | "cheque" | "cash" | "other";
export const RECEIPT_MODES: ReceiptMode[] = ["upi", "neft_rtgs", "cheque", "cash", "other"];

export type Receipt = {
  id: string;
  amount: number;
  receivedOn: string;
  mode: ReceiptMode;
  reference: string | null;
  notes: string | null;
  status: "provisional" | "confirmed" | "cancelled";
  allocated: number;
  unallocated: number;
  createdAt: string;
  source: "leo" | "tally";
  /** Set when a Leo receipt has been confirmed by a Tally receipt. */
  matched: boolean;
};

export type PaymentPromise = {
  id: string;
  promisedOn: string;
  amount: number;
  note: string | null;
  status: PromiseStatus;
  invoiceId: string | null;
  createdAt: string;
};

export type Activity = {
  id: string;
  kind: ActivityKind;
  outcome: ActivityOutcome | null;
  note: string | null;
  nextActionOn: string | null;
  actorId: string | null;
  occurredAt: string;
};

export type Customer360 = {
  customer: Customer;
  balance: CustomerBalance;
  contacts: Contact[];
  invoices: Invoice[];
  receipts: Receipt[];
  promises: PaymentPromise[];
  activities: Activity[];
  tallyEnabled: boolean;
  msmeEnabled: boolean;
  remindersPaused: boolean;
};

export type PromiseDue = { id: string; customerId: string; customerName: string; amount: number; note: string | null };
export type MsmeAlert = { customerId: string; customerName: string; deadline: string; amount: number };
export type Member = { userId: string; name: string };
