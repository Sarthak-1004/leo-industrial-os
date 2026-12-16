import { getDictionary } from "@/i18n/config";
import { isRole } from "@/lib/auth/permissions";
import { formatDate, formatDay, formatINR } from "@/lib/format";

/**
 * Email content (NOT-03) in English, Gujarati and Hindi. The Gujarati and Hindi wording are drafts
 * until reviewed by native speakers, like the rest of the UI (LANG-02).
 */

export type EmailLang = "en" | "gu" | "hi";
export type EmailKind = "invitation" | "statement";
export type RenderedEmail = { subject: string; text: string; html: string };

type Invoice = { ref: string; due: string; balance_paise: number; days_overdue: number };

const copy = {
  en: {
    inviteSubject: "{inviter} invited you to {company} on Leo",
    inviteBody: "{inviter} has invited you to join {company} on Leo Industrial OS as {role}.",
    inviteAction: "Accept the invitation",
    inviteExpires: "This link works once and expires on {date}.",
    inviteIgnore: "If you were not expecting this, you can ignore this email.",
    statementSubject: "Statement of account from {company}",
    statementGreeting: "Dear {name},",
    statementBody: "Here is your statement of account with {company}.",
    outstanding: "Outstanding",
    overdue: "of which overdue",
    invoice: "Invoice",
    due: "Due",
    balance: "Balance",
    daysOverdue: "{days} days overdue",
    more: "and {count} more invoices",
    statementAction: "View the full statement and pay",
    statementValid: "The link is valid for 30 days.",
    statementIgnore: "If you have already paid, thank you, and please ignore this email.",
    footer: "Sent by {company} using Leo Industrial OS.",
  },
  gu: {
    inviteSubject: "{inviter} એ તમને Leo પર {company} માં આમંત્રિત કર્યા છે",
    inviteBody: "{inviter} એ તમને Leo Industrial OS પર {company} માં {role} તરીકે જોડાવા આમંત્રણ આપ્યું છે.",
    inviteAction: "આમંત્રણ સ્વીકારો",
    inviteExpires: "આ લિંક એક જ વાર ચાલે છે અને {date} એ સમાપ્ત થાય છે.",
    inviteIgnore: "જો તમે આની અપેક્ષા રાખતા ન હો, તો આ ઇમેઇલને અવગણો.",
    statementSubject: "{company} તરફથી ખાતાનું સ્ટેટમેન્ટ",
    statementGreeting: "પ્રિય {name},",
    statementBody: "{company} સાથેના તમારા ખાતાનું સ્ટેટમેન્ટ નીચે છે.",
    outstanding: "બાકી રકમ",
    overdue: "જેમાંથી મુદત વીતેલી",
    invoice: "બિલ",
    due: "મુદત",
    balance: "બાકી",
    daysOverdue: "{days} દિવસ મોડું",
    more: "અને બીજા {count} બિલ",
    statementAction: "પૂરું સ્ટેટમેન્ટ જુઓ અને ચુકવણી કરો",
    statementValid: "લિંક 30 દિવસ માટે માન્ય છે.",
    statementIgnore: "જો તમે ચુકવણી કરી દીધી હોય, તો આભાર; આ ઇમેઇલને અવગણો.",
    footer: "{company} દ્વારા Leo Industrial OS થી મોકલેલ.",
  },
  hi: {
    inviteSubject: "{inviter} ने आपको Leo पर {company} में आमंत्रित किया है",
    inviteBody: "{inviter} ने आपको Leo Industrial OS पर {company} में {role} के रूप में जुड़ने के लिए आमंत्रित किया है।",
    inviteAction: "आमंत्रण स्वीकार करें",
    inviteExpires: "यह लिंक एक बार चलता है और {date} को समाप्त होता है।",
    inviteIgnore: "अगर आपको इसकी उम्मीद नहीं थी, तो इस ईमेल को अनदेखा करें।",
    statementSubject: "{company} की ओर से खाते का स्टेटमेंट",
    statementGreeting: "प्रिय {name},",
    statementBody: "{company} के साथ आपके खाते का स्टेटमेंट नीचे है।",
    outstanding: "बकाया",
    overdue: "जिसमें से अवधि पार",
    invoice: "बिल",
    due: "देय तिथि",
    balance: "बकाया",
    daysOverdue: "{days} दिन देर",
    more: "और {count} बिल",
    statementAction: "पूरा स्टेटमेंट देखें और भुगतान करें",
    statementValid: "लिंक 30 दिनों के लिए मान्य है।",
    statementIgnore: "अगर आप भुगतान कर चुके हैं, तो धन्यवाद; इस ईमेल को अनदेखा करें।",
    footer: "{company} द्वारा Leo Industrial OS से भेजा गया।",
  },
} satisfies Record<EmailLang, Record<string, string>>;

type Key = keyof (typeof copy)["en"];

const escapeHtml = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");

function translator(lang: EmailLang) {
  return (key: Key, vars: Record<string, string | number> = {}) =>
    copy[lang][key].replace(/\{(\w+)\}/g, (m, name: string) => (name in vars ? String(vars[name]) : m));
}

/** Plain, readable HTML: works in every mail client and degrades to the text part. */
function layout(lang: EmailLang, company: string, blocks: string[]): string {
  return [
    `<!doctype html><html lang="${lang}"><body style="margin:0;padding:24px;background:#f6f6f4;font-family:Arial,Helvetica,sans-serif;color:#1c1b1a">`,
    `<div style="max-width:560px;margin:0 auto;background:#ffffff;border:1px solid #e4e2de;border-radius:8px;padding:24px">`,
    ...blocks,
    `<p style="margin:24px 0 0;font-size:12px;color:#6b6865">${escapeHtml(translator(lang)("footer", { company }))}</p>`,
    `</div></body></html>`,
  ].join("");
}

const p = (s: string) => `<p style="margin:0 0 12px;font-size:15px;line-height:1.5">${escapeHtml(s)}</p>`;
const button = (href: string, label: string) =>
  `<p style="margin:20px 0"><a href="${escapeHtml(href)}" style="display:inline-block;background:#e8590c;color:#ffffff;text-decoration:none;padding:12px 20px;border-radius:6px;font-weight:bold">${escapeHtml(label)}</a></p>`;

export function renderEmail(
  kind: EmailKind,
  language: string,
  params: Record<string, unknown>,
  ctx: { link: string },
): RenderedEmail {
  const lang: EmailLang = language === "gu" || language === "hi" ? language : "en";
  const t = translator(lang);
  const company = String(params.company ?? "Leo");

  if (kind === "invitation") {
    const inviter = String(params.inviter ?? company);
    const role = isRole(params.role) ? getDictionary(lang).roles[params.role] : String(params.role ?? "");
    const date = params.expires_at ? formatDate(new Date(String(params.expires_at))) : "";
    const lines = [t("inviteBody", { inviter, company, role }), t("inviteExpires", { date }), t("inviteIgnore")];
    return {
      subject: t("inviteSubject", { inviter, company }),
      text: [lines[0], "", `${t("inviteAction")}: ${ctx.link}`, "", lines[1], lines[2]].join("\n"),
      html: layout(lang, company, [p(lines[0]), button(ctx.link, t("inviteAction")), p(lines[1]), p(lines[2])]),
    };
  }

  const name = String(params.contact_name || params.customer_name || "");
  const total = Number(params.total_paise ?? 0);
  const overdue = Number(params.overdue_paise ?? 0);
  const invoices = (Array.isArray(params.invoices) ? params.invoices : []) as Invoice[];
  const count = Number(params.invoice_count ?? invoices.length);
  const amountLine = `${t("outstanding")}: ${formatINR(total)}` + (overdue > 0 ? ` (${t("overdue")} ${formatINR(overdue)})` : "");
  const invoiceText = invoices.map(
    (i) => `• ${i.ref} · ${t("due")} ${formatDay(i.due)} · ${formatINR(Number(i.balance_paise))}` +
      (i.days_overdue > 0 ? ` · ${t("daysOverdue", { days: i.days_overdue })}` : ""),
  );
  if (count > invoices.length) invoiceText.push(t("more", { count: count - invoices.length }));

  const td = "padding:6px 8px;border-bottom:1px solid #e4e2de;font-size:14px";
  const table = invoices.length === 0 ? "" : [
    `<table style="width:100%;border-collapse:collapse;margin:8px 0 12px">`,
    `<tr><th align="left" style="${td}">${escapeHtml(t("invoice"))}</th><th align="left" style="${td}">${escapeHtml(t("due"))}</th>`,
    `<th align="right" style="${td}">${escapeHtml(t("balance"))}</th></tr>`,
    ...invoices.map((i) =>
      `<tr><td style="${td}">${escapeHtml(i.ref)}</td><td style="${td}">${escapeHtml(formatDay(i.due))}` +
      (i.days_overdue > 0 ? ` <span style="color:#b42318">(${escapeHtml(t("daysOverdue", { days: i.days_overdue }))})</span>` : "") +
      `</td><td align="right" style="${td}">${escapeHtml(formatINR(Number(i.balance_paise)))}</td></tr>`),
    `</table>`,
    count > invoices.length ? p(t("more", { count: count - invoices.length })) : "",
  ].join("");

  return {
    subject: t("statementSubject", { company }),
    text: [
      name ? t("statementGreeting", { name }) : "",
      t("statementBody", { company }),
      "",
      amountLine,
      ...invoiceText,
      "",
      `${t("statementAction")}: ${ctx.link}`,
      t("statementValid"),
      "",
      t("statementIgnore"),
    ].filter((line, i, all) => line !== "" || (i > 0 && all[i - 1] !== "")).join("\n").trim(),
    html: layout(lang, company, [
      name ? p(t("statementGreeting", { name })) : "",
      p(t("statementBody", { company })),
      `<p style="margin:0 0 12px;font-size:18px;font-weight:bold">${escapeHtml(amountLine)}</p>`,
      table,
      button(ctx.link, t("statementAction")),
      p(t("statementValid")),
      p(t("statementIgnore")),
    ]),
  };
}
