import { formatDay, formatINR, formatINRCompact } from "@/lib/format";

/**
 * WhatsApp message templates (WA-05). Business-initiated messages must use templates that Meta
 * has approved, so the text here is exactly what gets submitted for approval, per language.
 * {{1}}, {{2}}… are filled from `params` in order. Parameters may not contain new lines.
 *
 * Meta template name = `leo_<key>`, category UTILITY, languages en / gu / hi.
 * Gujarati and Hindi wording: review with native speakers before submitting (PRD LANG-02).
 * The MSME wording must be approved by a CA before it is enabled (PRD D-06, COL-10).
 */

export type Lang = "en" | "gu" | "hi";
export type TemplateKey =
  | "payment_reminder_polite"
  | "payment_reminder_firm"
  | "payment_reminder_msme"
  | "owner_digest"
  | "accounts_digest"
  | "sales_digest"
  | "store_digest"
  | "owner_weekly"
  | "dispatch_update"
  | "report_collections"
  | "report_sales"
  | "report_stock"
  | "report_actions";

type Template = { params: string[]; body: Record<Lang, string> };

export const TEMPLATES: Record<TemplateKey, Template> = {
  payment_reminder_polite: {
    params: ["customer", "company", "amount", "invoice_count", "oldest_due", "link"],
    body: {
      en: "Namaste {{1}}, this is a gentle reminder from {{2}}. {{3}} is outstanding on {{4}} invoice(s), the oldest due on {{5}}. View the statement and pay by UPI: {{6}} If already paid, please ignore this message. Reply STOP to stop reminders.",
      gu: "નમસ્તે {{1}}, {{2}} તરફથી નમ્ર યાદી. {{4}} બિલ પર {{3}} બાકી છે, સૌથી જૂની મુદત {{5}} હતી. સ્ટેટમેન્ટ જુઓ અને UPI થી ચૂકવો: {{6}} જો ચૂકવણી થઈ ગઈ હોય તો આ સંદેશ અવગણો. રિમાઇન્ડર બંધ કરવા STOP લખો.",
      hi: "नमस्ते {{1}}, {{2}} की ओर से विनम्र स्मरण. {{4}} बिल पर {{3}} बकाया है, सबसे पुरानी देय तिथि {{5}} थी. स्टेटमेंट देखें और UPI से भुगतान करें: {{6}} यदि भुगतान हो चुका है तो कृपया इस संदेश को अनदेखा करें. रिमाइंडर बंद करने के लिए STOP लिखें.",
    },
  },
  payment_reminder_firm: {
    params: ["customer", "amount", "company", "invoice_count", "oldest_days", "link"],
    body: {
      en: "Dear {{1}}, {{2}} payable to {{3}} is overdue on {{4}} invoice(s), the oldest by {{5}} days. Please arrange payment today. Statement and UPI payment: {{6}} Reply STOP to stop reminders.",
      gu: "પ્રિય {{1}}, {{3}} ને ચૂકવવાના {{2}} ની મુદત {{4}} બિલ પર વીતી ગઈ છે, સૌથી જૂના બિલને {{5}} દિવસ થયા. કૃપા કરી આજે ચૂકવણી કરો. સ્ટેટમેન્ટ અને UPI ચૂકવણી: {{6}} રિમાઇન્ડર બંધ કરવા STOP લખો.",
      hi: "प्रिय {{1}}, {{3}} को देय {{2}} का भुगतान {{4}} बिल पर अतिदेय है, सबसे पुराना {{5}} दिन से. कृपया आज भुगतान की व्यवस्था करें. स्टेटमेंट और UPI भुगतान: {{6}} रिमाइंडर बंद करने के लिए STOP लिखें.",
    },
  },
  payment_reminder_msme: {
    params: ["customer", "company", "amount", "msme_deadline", "link"],
    body: {
      en: "Dear {{1}}, {{2}} is a registered MSME supplier. Under the MSMED Act, payment of {{3}} is due by {{4}}; payments made later may not be deductible under Section 43B(h) of the Income-tax Act. Statement and UPI payment: {{5}} Reply STOP to stop reminders.",
      gu: "પ્રિય {{1}}, {{2}} નોંધાયેલ MSME સપ્લાયર છે. MSMED કાયદા મુજબ {{3}} ની ચૂકવણી {{4}} સુધીમાં કરવાની છે; પછી થયેલી ચૂકવણી આવકવેરા કાયદાની કલમ 43B(h) હેઠળ કપાતપાત્ર ન પણ રહે. સ્ટેટમેન્ટ અને UPI ચૂકવણી: {{5}} રિમાઇન્ડર બંધ કરવા STOP લખો.",
      hi: "प्रिय {{1}}, {{2}} पंजीकृत MSME आपूर्तिकर्ता है. MSMED अधिनियम के अनुसार {{3}} का भुगतान {{4}} तक देय है; बाद में किया गया भुगतान आयकर अधिनियम की धारा 43B(h) के तहत कटौती योग्य नहीं भी हो सकता. स्टेटमेंट और UPI भुगतान: {{5}} रिमाइंडर बंद करने के लिए STOP लिखें.",
    },
  },
  owner_digest: {
    params: ["company", "date", "collected", "outstanding", "overdue", "overdue_accounts", "promises", "top", "msme", "app_link"],
    body: {
      en: "Good morning. Leo summary for {{1}}, {{2}}. Collected yesterday: {{3}}. Outstanding: {{4}}. Overdue: {{5}} across {{6}} accounts. Promises due today: {{7}}. Top overdue: {{8}}. 43B(h) at risk: {{9}}. Details: {{10}}",
      gu: "સુપ્રભાત. {{1}} માટે Leo સારાંશ, {{2}}. ગઈકાલે વસૂલ: {{3}}. કુલ બાકી: {{4}}. મુદત વીતેલ: {{5}}, {{6}} ખાતામાં. આજે ચૂકવણીના વચનો: {{7}}. સૌથી વધુ બાકી: {{8}}. 43B(h) જોખમ: {{9}}. વિગત: {{10}}",
      hi: "सुप्रभात. {{1}} के लिए Leo सारांश, {{2}}. कल वसूली: {{3}}. कुल बकाया: {{4}}. अतिदेय: {{5}}, {{6}} खातों में. आज के भुगतान वादे: {{7}}. सबसे अधिक बकाया: {{8}}. 43B(h) जोखिम: {{9}}. विवरण: {{10}}",
    },
  },
  dispatch_update: {
    params: ["customer", "order_number", "company", "items", "transporter", "lr_number", "vehicle_no", "link"],
    body: {
      en: "Namaste {{1}}, your order {{2}} from {{3}} has been dispatched: {{4}}. Transporter: {{5}}, LR: {{6}}, vehicle: {{7}}. Track your order: {{8}}",
      gu: "નમસ્તે {{1}}, {{3}} તરફથી તમારો ઓર્ડર {{2}} રવાના થયો છે: {{4}}. ટ્રાન્સપોર્ટર: {{5}}, LR: {{6}}, વાહન: {{7}}. ઓર્ડર જુઓ: {{8}}",
      hi: "नमस्ते {{1}}, {{3}} से आपका ऑर्डर {{2}} रवाना हो गया है: {{4}}. ट्रांसपोर्टर: {{5}}, LR: {{6}}, वाहन: {{7}}. ऑर्डर देखें: {{8}}",
    },
  },
  accounts_digest: {
    params: ["company", "date", "overdue", "overdue_accounts", "promises", "top", "app_link"],
    body: {
      en: "Good morning. To collect today for {{1}}, {{2}}: {{3}} overdue across {{4}} accounts. Promises due today: {{5}}. Call first: {{6}}. Open Leo: {{7}}",
      gu: "સુપ્રભાત. {{1}} માટે આજની વસૂલાત, {{2}}: {{4}} ખાતામાં {{3}} મુદત વીતેલ. આજે ચૂકવણીના વચનો: {{5}}. પહેલા ફોન કરો: {{6}}. Leo ખોલો: {{7}}",
      hi: "सुप्रभात. {{1}} के लिए आज की वसूली, {{2}}: {{4}} खातों में {{3}} अतिदेय. आज के भुगतान वादे: {{5}}. पहले फ़ोन करें: {{6}}. Leo खोलें: {{7}}",
    },
  },
  // DIG-02 role digests: sales (follow-ups, quotes) and store (dispatches, stock). No money figures for the store.
  sales_digest: {
    params: ["company", "date", "followups", "follow_list", "quotes_expiring", "orders_due", "app_link"],
    body: {
      en: "Good morning. Sales for {{1}}, {{2}}: {{3}} enquiry follow-ups due ({{4}}). Quotations expiring in 3 days: {{5}}. Orders due for delivery: {{6}}. Open Leo: {{7}}",
      gu: "સુપ્રભાત. {{1}} વેચાણ, {{2}}: {{3}} પૂછપરછ ફોલો-અપ બાકી ({{4}}). 3 દિવસમાં પૂરા થતા ક્વોટેશન: {{5}}. ડિલિવરી માટે બાકી ઓર્ડર: {{6}}. Leo ખોલો: {{7}}",
      hi: "सुप्रभात. {{1}} बिक्री, {{2}}: {{3}} पूछताछ फ़ॉलो-अप बाकी ({{4}}). 3 दिन में समाप्त होने वाले कोटेशन: {{5}}. डिलीवरी के लिए बाकी ऑर्डर: {{6}}. Leo खोलें: {{7}}",
    },
  },
  store_digest: {
    params: ["company", "date", "dispatches_due", "due_list", "low", "low_items", "jobwork_near", "receipts_due", "app_link"],
    body: {
      en: "Good morning. Store for {{1}}, {{2}}: {{3}} orders due for dispatch ({{4}}). Below minimum stock: {{5}} items ({{6}}). Job-work challans near the return deadline: {{7}}. Purchase deliveries due or late: {{8}}. Open Leo: {{9}}",
      gu: "સુપ્રભાત. {{1}} સ્ટોર, {{2}}: {{3}} ઓર્ડર રવાનગી માટે બાકી ({{4}}). ન્યૂનતમથી ઓછો સ્ટોક: {{5}} આઇટમ ({{6}}). પરત તારીખ નજીક જોબ-વર્ક ચલણ: {{7}}. બાકી કે મોડી ખરીદી ડિલિવરી: {{8}}. Leo ખોલો: {{9}}",
      hi: "सुप्रभात. {{1}} स्टोर, {{2}}: {{3}} ऑर्डर रवानगी के लिए बाकी ({{4}}). न्यूनतम से कम स्टॉक: {{5}} आइटम ({{6}}). वापसी तिथि के पास जॉब-वर्क चालान: {{7}}. बाकी या देर वाली खरीद डिलीवरी: {{8}}. Leo खोलें: {{9}}",
    },
  },
  // DIG-04 weekly owner summary, Monday morning: last week against the week before.
  owner_weekly: {
    params: ["company", "week", "collected_week", "collected_prev", "orders_week", "orders_prev", "enquiries_week", "enquiries_prev", "outstanding", "overdue", "app_link"],
    body: {
      en: "Leo weekly summary for {{1}}, {{2}}. Collected: {{3}} (week before: {{4}}). Orders booked: {{5}} (week before: {{6}}). New enquiries: {{7}} (week before: {{8}}). Outstanding now: {{9}}, overdue: {{10}}. Details: {{11}}",
      gu: "{{1}} માટે Leo સાપ્તાહિક સારાંશ, {{2}}. વસૂલ: {{3}} (આગલું અઠવાડિયું: {{4}}). બુક થયેલ ઓર્ડર: {{5}} (આગલું અઠવાડિયું: {{6}}). નવી પૂછપરછ: {{7}} (આગલું અઠવાડિયું: {{8}}). હાલ બાકી: {{9}}, મુદત વીતેલ: {{10}}. વિગત: {{11}}",
      hi: "{{1}} के लिए Leo साप्ताहिक सारांश, {{2}}. वसूली: {{3}} (पिछला सप्ताह: {{4}}). बुक हुए ऑर्डर: {{5}} (पिछला सप्ताह: {{6}}). नई पूछताछ: {{7}} (पिछला सप्ताह: {{8}}). अभी बकाया: {{9}}, अतिदेय: {{10}}. विवरण: {{11}}",
    },
  },
  // DASH-06 scheduled reports (staff bot). {{3}} in collections/sales is the period in days.
  report_collections: {
    params: ["company", "date", "period", "collected_period", "outstanding", "overdue", "overdue_accounts", "top", "app_link"],
    body: {
      en: "Leo collections report for {{1}}, {{2}}. Collected in the last {{3}} day(s): {{4}}. Outstanding: {{5}}. Overdue: {{6}} across {{7}} accounts. Top overdue: {{8}}. Details: {{9}}",
      gu: "{{1}} માટે Leo વસૂલાત રિપોર્ટ, {{2}}. છેલ્લા {{3}} દિવસમાં વસૂલ: {{4}}. કુલ બાકી: {{5}}. મુદત વીતેલ: {{6}}, {{7}} ખાતામાં. સૌથી વધુ બાકી: {{8}}. વિગત: {{9}}",
      hi: "{{1}} के लिए Leo वसूली रिपोर्ट, {{2}}. पिछले {{3}} दिन में वसूली: {{4}}. कुल बकाया: {{5}}. अतिदेय: {{6}}, {{7}} खातों में. सबसे अधिक बकाया: {{8}}. विवरण: {{9}}",
    },
  },
  report_sales: {
    params: ["company", "date", "period", "enquiries", "quotes", "orders", "orders_value", "dispatches", "delayed", "app_link"],
    body: {
      en: "Leo sales report for {{1}}, {{2}}, last {{3}} day(s): {{4}} new enquiries, {{5}} quotations, {{6}} orders worth {{7}}, {{8}} dispatches. Orders running late: {{9}}. Details: {{10}}",
      gu: "{{1}} માટે Leo વેચાણ રિપોર્ટ, {{2}}, છેલ્લા {{3}} દિવસ: {{4}} નવી પૂછપરછ, {{5}} ક્વોટેશન, {{7}} ના {{6}} ઓર્ડર, {{8}} રવાનગી. મોડા ઓર્ડર: {{9}}. વિગત: {{10}}",
      hi: "{{1}} के लिए Leo बिक्री रिपोर्ट, {{2}}, पिछले {{3}} दिन: {{4}} नई पूछताछ, {{5}} कोटेशन, {{7}} के {{6}} ऑर्डर, {{8}} रवानगी. देर वाले ऑर्डर: {{9}}. विवरण: {{10}}",
    },
  },
  report_stock: {
    params: ["company", "date", "low", "reorder", "reorder_items", "expiring", "jobwork_near", "app_link"],
    body: {
      en: "Leo stock report for {{1}}, {{2}}. Below minimum: {{3}} items. To reorder: {{4}} ({{5}}). Batches expiring within 30 days: {{6}}. Job-work challans near the return deadline: {{7}}. Details: {{8}}",
      gu: "{{1}} માટે Leo સ્ટોક રિપોર્ટ, {{2}}. ન્યૂનતમથી ઓછી: {{3}} આઇટમ. ફરી મંગાવવી: {{4}} ({{5}}). 30 દિવસમાં સમાપ્ત થતી બેચ: {{6}}. પરત તારીખ નજીક જોબ-વર્ક ચલણ: {{7}}. વિગત: {{8}}",
      hi: "{{1}} के लिए Leo स्टॉक रिपोर्ट, {{2}}. न्यूनतम से कम: {{3}} आइटम. फिर से मँगाने हैं: {{4}} ({{5}}). 30 दिन में समाप्त होने वाले बैच: {{6}}. वापसी तिथि के पास जॉब-वर्क चालान: {{7}}. विवरण: {{8}}",
    },
  },
  report_actions: {
    params: ["company", "date", "action_count", "actions", "app_link"],
    body: {
      en: "Leo next actions for {{1}}, {{2}}: {{3}} items need attention. Do first: {{4}}. Open Leo: {{5}}",
      gu: "{{1}} માટે Leo આગળનાં કામ, {{2}}: {{3}} બાબત પર ધ્યાન જોઈએ. પહેલાં કરો: {{4}}. Leo ખોલો: {{5}}",
      hi: "{{1}} के लिए Leo अगले काम, {{2}}: {{3}} बातों पर ध्यान चाहिए. पहले करें: {{4}}. Leo खोलें: {{5}}",
    },
  },
};

export const metaTemplateName = (key: TemplateKey) => `leo_${key}`;

type Invoice = { ref: string; due: string; balance_paise: number; days_overdue: number };
type Summary = { outstanding_paise: number; overdue_paise: number; overdue_accounts: number; promises_today_paise: number; msme_at_risk_paise: number };

/** Values for every possible parameter, from a message's stored params plus send-time extras. */
export function paramValues(params: Record<string, unknown>, extras: { link?: string; appUrl?: string }): Record<string, string> {
  const invoices = (params.invoices as Invoice[] | undefined) ?? [];
  const summary = params.summary as Summary | undefined;
  const top = (params.top as { name: string; overdue_paise: number; days: number }[] | undefined) ?? [];
  const clean = (s: string) => s.replace(/[\r\n\t]+/g, " ").replace(/ {5,}/g, "    ").trim();
  const values: Record<string, string> = {
    customer: String(params.customer_name ?? ""),
    company: String(params.company ?? ""),
    amount: formatINR(Number(params.total_paise ?? 0)),
    invoice_count: String(params.invoice_count ?? invoices.length),
    oldest_due: invoices[0] ? formatDay(invoices[0].due) : "—",
    oldest_days: String(params.oldest_days ?? 0),
    msme_deadline: params.msme_deadline ? formatDay(String(params.msme_deadline)) : "—",
    link: extras.link ?? "",
    date: params.date ? formatDay(String(params.date)) : "",
    collected: formatINRCompact(Number(params.collected_yesterday_paise ?? 0)),
    outstanding: formatINRCompact(summary?.outstanding_paise ?? 0),
    overdue: formatINRCompact(summary?.overdue_paise ?? 0),
    overdue_accounts: String(summary?.overdue_accounts ?? 0),
    promises: formatINRCompact(summary?.promises_today_paise ?? 0),
    msme: formatINRCompact(summary?.msme_at_risk_paise ?? 0),
    top: top.length ? top.map((c) => `${c.name} ${formatINRCompact(c.overdue_paise)} (${c.days}d)`).join("; ") : "—",
    app_link: extras.appUrl ?? "",
    order_number: String(params.order_number ?? ""),
    items: String(params.items ?? ""),
    transporter: String(params.transporter ?? "—"),
    lr_number: String(params.lr_number ?? "—"),
    vehicle_no: String(params.vehicle_no ?? "—"),
    period: String(params.period_days ?? 7),
    collected_period: formatINRCompact(Number(params.collected_paise ?? 0)),
    enquiries: String(params.enquiries ?? 0),
    quotes: String(params.quotes ?? 0),
    orders: String(params.orders ?? 0),
    orders_value: formatINRCompact(Number(params.orders_paise ?? 0)),
    dispatches: String(params.dispatches ?? 0),
    delayed: String(params.delayed ?? 0),
    low: String(params.low ?? 0),
    reorder: String(params.reorder ?? 0),
    reorder_items: String(params.reorder_items || "—"),
    expiring: String(params.expiring ?? 0),
    jobwork_near: String(params.jobwork_near ?? 0),
    action_count: String(params.action_count ?? 0),
    actions: String(params.actions || "—"),
    followups: String(params.followups ?? 0),
    follow_list: String(params.follow_list || "—"),
    quotes_expiring: String(params.quotes_expiring ?? 0),
    orders_due: String(params.orders_due ?? 0),
    dispatches_due: String(params.dispatches_due ?? 0),
    receipts_due: String(params.receipts_due ?? 0),
    due_list: String(params.due_list || "—"),
    low_items: String(params.low_items || "—"),
    week: params.week_from && params.week_to ? `${formatDay(String(params.week_from))} – ${formatDay(String(params.week_to))}` : "",
    collected_week: formatINRCompact(Number(params.collected_week_paise ?? 0)),
    collected_prev: formatINRCompact(Number(params.collected_prev_paise ?? 0)),
    orders_week: formatINRCompact(Number(params.orders_week_paise ?? 0)),
    orders_prev: formatINRCompact(Number(params.orders_prev_paise ?? 0)),
    enquiries_week: String(params.enquiries_week ?? 0),
    enquiries_prev: String(params.enquiries_prev ?? 0),
  };
  return Object.fromEntries(Object.entries(values).map(([k, v]) => [k, clean(v) || "—"]));
}

/** Ordered parameters for the provider, and the full text (for previews, logs and the dev provider). */
export function renderTemplate(key: TemplateKey, lang: Lang, params: Record<string, unknown>, extras: { link?: string; appUrl?: string } = {}) {
  const template = TEMPLATES[key];
  const values = paramValues(params, extras);
  const ordered = template.params.map((p) => values[p]);
  const text = template.body[lang].replace(/\{\{(\d+)\}\}/g, (_, n: string) => ordered[Number(n) - 1] ?? "");
  return { name: metaTemplateName(key), params: ordered, text };
}

export function isTemplateKey(value: unknown): value is TemplateKey {
  return typeof value === "string" && value in TEMPLATES;
}
