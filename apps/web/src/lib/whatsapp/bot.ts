import { formatDay, formatINR, formatINRCompact } from "@/lib/format";
import type { Lang } from "./templates";

/**
 * Staff bot (WA-01, WA-02): short commands, answers in the user's language, amounts from the
 * same database queries as the dashboard. Unknown numbers get no data.
 */

export type Rpc = (fn: string, args: Record<string, unknown>) => Promise<unknown>;

export type BotCommand =
  | { kind: "today" }
  | { kind: "overdue" }
  | { kind: "followups" }
  | { kind: "balance"; name: string }
  | { kind: "company"; index: number | null }
  | { kind: "help" };

const WORDS: Record<Exclude<BotCommand["kind"], "balance" | "company" | "help">, string[]> = {
  today: ["today", "aaj", "aaje", "આજે", "આજ", "आज", "summary", "1"],
  overdue: ["overdue", "baki", "bakaya", "બાકી", "बकाया", "due", "2"],
  followups: ["followups", "follow-ups", "followup", "follow", "ફોલોઅપ", "ફોલો-અપ", "फ़ॉलो-अप", "फॉलोअप", "3"],
};

export function parseCommand(input: string): BotCommand {
  const text = input.trim().replace(/\s+/g, " ");
  const lower = text.toLowerCase();
  for (const [kind, words] of Object.entries(WORDS)) {
    if (words.includes(lower)) return { kind } as BotCommand;
  }
  const balance = text.match(/^(?:balance|bal|bakī|baki of|બેલેન્સ|બાકી|बैलेंस|बकाया)\s+(.{2,60})$/i);
  if (balance) return { kind: "balance", name: balance[1] };
  const company = lower.match(/^(?:company|switch|કંપની|कंपनी)(?:\s+(\d{1,2}))?$/);
  if (company) return { kind: "company", index: company[1] ? Number(company[1]) : null };
  return { kind: "help" };
}

const T: Record<Lang, Record<string, string>> = {
  en: {
    unknown: "This number is not registered with Leo. Ask your company admin to add you, using this mobile number.",
    help: "Leo commands:\n1 today – collections summary\n2 overdue – customers to chase\n3 followups – your follow-ups due\nbalance <name> – a customer's balance\ncompany – switch company",
    denied: "Your role in {company} does not include collections.",
    today: "{company} · {date}\nOutstanding {outstanding}\nOverdue {overdue} ({accounts} accounts)\nCollected today {today}\nPromises due today {promises}",
    overdue: "Top overdue in {company}:",
    noOverdue: "No overdue customers in {company}.",
    followups: "Your follow-ups due in {company}:",
    noFollowups: "No follow-ups due today.",
    balance: "{name}: outstanding {outstanding}, overdue {overdue}",
    oldest: ", oldest {days} days",
    noMatch: "No customer matching \"{name}\" in {company}.",
    companies: "Your companies (reply company <number>):",
    switched: "Now answering for {company}.",
    more: "More on Leo: {link}",
  },
  gu: {
    unknown: "આ નંબર Leo માં નોંધાયેલ નથી. આ મોબાઇલ નંબરથી તમને ઉમેરવા તમારી કંપનીના એડમિનને કહો.",
    help: "Leo આદેશો:\n1 આજે – વસૂલાત સારાંશ\n2 બાકી – ઉઘરાણી માટે ગ્રાહકો\n3 ફોલોઅપ – તમારા બાકી ફોલો-અપ\nબેલેન્સ <નામ> – ગ્રાહકનું બેલેન્સ\nકંપની – કંપની બદલો",
    denied: "{company} માં તમારી ભૂમિકામાં વસૂલાતનો સમાવેશ નથી.",
    today: "{company} · {date}\nકુલ બાકી {outstanding}\nમુદત વીતેલ {overdue} ({accounts} ખાતા)\nઆજે વસૂલ {today}\nઆજે વચનો {promises}",
    overdue: "{company} માં સૌથી વધુ બાકી:",
    noOverdue: "{company} માં કોઈ મુદત વીતેલ ગ્રાહક નથી.",
    followups: "{company} માં તમારા બાકી ફોલો-અપ:",
    noFollowups: "આજે કોઈ ફોલો-અપ બાકી નથી.",
    balance: "{name}: બાકી {outstanding}, મુદત વીતેલ {overdue}",
    oldest: ", સૌથી જૂનું {days} દિવસ",
    noMatch: "{company} માં \"{name}\" નામનો ગ્રાહક મળ્યો નથી.",
    companies: "તમારી કંપનીઓ (કંપની <નંબર> લખો):",
    switched: "હવે {company} માટે જવાબ.",
    more: "Leo માં વધુ: {link}",
  },
  hi: {
    unknown: "यह नंबर Leo में पंजीकृत नहीं है. इस मोबाइल नंबर से आपको जोड़ने के लिए अपनी कंपनी के एडमिन से कहें.",
    help: "Leo कमांड:\n1 आज – वसूली सारांश\n2 बकाया – वसूली के लिए ग्राहक\n3 फॉलोअप – आपके बाकी फ़ॉलो-अप\nबैलेंस <नाम> – ग्राहक का बैलेंस\nकंपनी – कंपनी बदलें",
    denied: "{company} में आपकी भूमिका में वसूली शामिल नहीं है.",
    today: "{company} · {date}\nकुल बकाया {outstanding}\nअतिदेय {overdue} ({accounts} खाते)\nआज वसूली {today}\nआज के वादे {promises}",
    overdue: "{company} में सबसे अधिक बकाया:",
    noOverdue: "{company} में कोई अतिदेय ग्राहक नहीं.",
    followups: "{company} में आपके बाकी फ़ॉलो-अप:",
    noFollowups: "आज कोई फ़ॉलो-अप बाकी नहीं.",
    balance: "{name}: बकाया {outstanding}, अतिदेय {overdue}",
    oldest: ", सबसे पुराना {days} दिन",
    noMatch: "{company} में \"{name}\" नाम का ग्राहक नहीं मिला.",
    companies: "आपकी कंपनियाँ (कंपनी <नंबर> लिखें):",
    switched: "अब {company} के लिए जवाब.",
    more: "Leo में और: {link}",
  },
};

const fill = (s: string, v: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (m, k: string) => (k in v ? String(v[k]) : m));

type Identity = { user_id: string; locale: Lang; active_tenant: string; tenants: { id: string; name: string; role: string }[] };
type Row = { name: string; outstanding_paise?: number; overdue_paise: number; days?: number; next?: string };

/** Answers one staff message. Returns the reply text (or null to stay silent). */
export async function handleBotMessage(rpc: Rpc, from: string, text: string, appUrl: string): Promise<{ reply: string; userId: string | null; tenantId: string | null }> {
  const me = (await rpc("worker_bot_identify", { p_phone: from })) as Identity | null;
  if (!me) return { reply: T.en.unknown, userId: null, tenantId: null };
  const lang: Lang = me.locale in T ? me.locale : "en";
  const t = T[lang];
  const command = parseCommand(text);
  let tenant = me.tenants.find((x) => x.id === me.active_tenant) ?? me.tenants[0];
  const done = (reply: string) => ({ reply, userId: me.user_id, tenantId: tenant.id });

  if (command.kind === "help") return done(t.help);
  if (command.kind === "company") {
    const chosen = command.index ? me.tenants[command.index - 1] : undefined;
    if (chosen && (await rpc("worker_bot_set_tenant", { p_user: me.user_id, p_tenant: chosen.id }))) {
      tenant = chosen;
      return done(fill(t.switched, { company: chosen.name }));
    }
    return done([t.companies, ...me.tenants.map((x, i) => `${i + 1}. ${x.name}${x.id === tenant.id ? " ✓" : ""}`)].join("\n"));
  }

  const result = (await rpc("worker_bot_query", {
    p_user: me.user_id,
    p_tenant: tenant.id,
    p_query: command.kind,
    p_arg: command.kind === "balance" ? command.name : null,
  })) as { denied?: boolean; summary?: Record<string, number | string>; customers?: Row[] };
  const company = tenant.name;
  if (result.denied) return done(fill(t.denied, { company }));

  switch (command.kind) {
    case "today": {
      const s = result.summary ?? {};
      return done(
        fill(t.today, {
          company,
          date: formatDay(String(s.today)),
          outstanding: formatINR(Number(s.outstanding_paise ?? 0)),
          overdue: formatINR(Number(s.overdue_paise ?? 0)),
          accounts: Number(s.overdue_accounts ?? 0),
          today: formatINR(Number(s.collected_today_paise ?? 0)),
          promises: formatINR(Number(s.promises_today_paise ?? 0)),
        }) + `\n${fill(t.more, { link: appUrl })}`,
      );
    }
    case "overdue": {
      const rows = result.customers ?? [];
      if (rows.length === 0) return done(fill(t.noOverdue, { company }));
      return done([fill(t.overdue, { company }), ...rows.map((r, i) => `${i + 1}. ${r.name} – ${formatINRCompact(r.overdue_paise)} (${r.days}d)`), fill(t.more, { link: `${appUrl}/collections` })].join("\n"));
    }
    case "followups": {
      const rows = result.customers ?? [];
      if (rows.length === 0) return done(t.noFollowups);
      return done([fill(t.followups, { company }), ...rows.map((r, i) => `${i + 1}. ${r.name} – ${formatINRCompact(r.overdue_paise)}`)].join("\n"));
    }
    case "balance": {
      const rows = result.customers ?? [];
      if (rows.length === 0) return done(fill(t.noMatch, { name: command.name, company }));
      return done(
        rows
          .map((r) => fill(t.balance, { name: r.name, outstanding: formatINR(r.outstanding_paise ?? 0), overdue: formatINR(r.overdue_paise) }) + (r.days ? fill(t.oldest, { days: r.days }) : ""))
          .join("\n"),
      );
    }
  }
}

/** Confirmation sent to a customer after STOP / START (within the 24 h service window). */
export const CONSENT_REPLY: Record<"opted_out" | "opted_in", Record<Lang, string>> = {
  opted_out: {
    en: "You will no longer receive payment reminders from {company} on WhatsApp. Reply START to receive them again.",
    gu: "હવેથી તમને {company} તરફથી WhatsApp પર ચૂકવણી રિમાઇન્ડર નહીં મળે. ફરી મેળવવા START લખો.",
    hi: "अब आपको {company} की ओर से WhatsApp पर भुगतान रिमाइंडर नहीं मिलेंगे. फिर से पाने के लिए START लिखें.",
  },
  opted_in: {
    en: "You will receive payment reminders from {company} on WhatsApp again. Reply STOP to stop.",
    gu: "તમને {company} તરફથી WhatsApp પર ફરી ચૂકવણી રિમાઇન્ડર મળશે. બંધ કરવા STOP લખો.",
    hi: "आपको {company} की ओर से WhatsApp पर फिर से भुगतान रिमाइंडर मिलेंगे. बंद करने के लिए STOP लिखें.",
  },
};
export const consentReply = (action: "opted_out" | "opted_in", lang: Lang, company: string) => fill(CONSENT_REPLY[action][lang] ?? CONSENT_REPLY[action].en, { company });
