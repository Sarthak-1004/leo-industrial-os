import { XMLParser } from "fast-xml-parser";
import { assertVoucherImportOnly, parseImportResponse } from "./writeback.ts";
import { assertReadOnly } from "./xml.ts";

/** Tally sometimes emits control characters as numeric entities (&#4;) that are invalid XML. */
export function sanitizeXml(text: string): string {
  return text
    .replace(/&#(x0*[0-8bcef]|x0*1[0-9a-f]|0*(?:[0-8]|1[1-2]|1[4-9]|2[0-9]|3[01]));/gi, "")
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, "");
}

/** Tally answers in UTF-8 or UTF-16 depending on version and settings. */
export function decodeTally(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes.subarray(2));
  if (bytes.length > 3 && bytes[1] === 0 && bytes[3] === 0) return new TextDecoder("utf-16le").decode(bytes);
  return new TextDecoder("utf-8").decode(bytes);
}

const parser = new XMLParser({
  ignoreAttributes: false,
  attributeNamePrefix: "@",
  parseTagValue: false,
  parseAttributeValue: false,
  trimValues: true,
  // Elements that may repeat are always arrays, even with a single entry.
  isArray: (name) => ["COMPANY", "LEDGER", "BILL", "VOUCHER", "ADDRESS", "ALLLEDGERENTRIES.LIST", "LEDGSTREGDETAILS.LIST"].includes(name),
});

export type XmlNode = Record<string, unknown>;

export function parseTally(text: string): XmlNode {
  const doc = parser.parse(sanitizeXml(text)) as XmlNode;
  const envelope = doc.ENVELOPE as XmlNode | undefined;
  const error = (envelope?.BODY as XmlNode | undefined)?.DATA as XmlNode | undefined;
  if (typeof envelope?.LINEERROR === "string") throw new Error(`Tally error: ${envelope.LINEERROR}`);
  if (typeof error?.LINEERROR === "string") throw new Error(`Tally error: ${error.LINEERROR}`);
  return doc;
}

/** All elements with the given tag anywhere in the document (Tally nests collections differently by version). */
export function findAll(node: unknown, tag: string, out: XmlNode[] = []): XmlNode[] {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, tag, out);
  } else if (node && typeof node === "object") {
    for (const [key, value] of Object.entries(node as XmlNode)) {
      if (key === tag) {
        for (const v of Array.isArray(value) ? value : [value]) if (v && typeof v === "object") out.push(v as XmlNode);
      } else {
        findAll(value, tag, out);
      }
    }
  }
  return out;
}

export type TallyTransport = (xml: string) => Promise<string>;

/** HTTP transport to TallyPrime on this machine. */
export function httpTransport(tallyUrl: string, timeoutMs = 120_000): TallyTransport {
  return async (xml) => {
    const res = await fetch(tallyUrl, {
      method: "POST",
      headers: { "Content-Type": "text/xml; charset=utf-8" },
      body: xml,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`Tally HTTP ${res.status}`);
    return decodeTally(new Uint8Array(await res.arrayBuffer()));
  };
}

export class TallyClient {
  private readonly transport: TallyTransport;
  constructor(transport: TallyTransport) {
    this.transport = transport;
  }

  async export(xml: string): Promise<XmlNode> {
    assertReadOnly(xml);
    return parseTally(await this.transport(xml));
  }

  /** TALLY-10: import one Leo voucher. Anything other than a tagged voucher import is refused. */
  async importVoucher(xml: string): Promise<{ ok: boolean; voucherId: string | null; error: string | null }> {
    assertVoucherImportOnly(xml);
    return parseImportResponse(sanitizeXml(await this.transport(xml)));
  }
}
