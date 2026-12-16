import { deflateRawSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { parseImportDate } from "./receivables";
import { readXlsx } from "./xlsx";

/** A minimal zip writer: enough to build .xlsx fixtures in memory. */
function zip(files: Record<string, string>, store: string[] = []): Uint8Array {
  const enc = new TextEncoder();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(files)) {
    const nameBytes = enc.encode(name);
    const raw = enc.encode(text);
    const stored = store.includes(name);
    const data = stored ? raw : new Uint8Array(deflateRawSync(raw));
    const local = new Uint8Array(30 + nameBytes.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(8, stored ? 0 : 8, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, raw.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(data, 30 + nameBytes.length);
    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(10, stored ? 0 : 8, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, raw.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }
  const centralSize = centrals.reduce((s, c) => s + c.length, 0);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, centrals.length, true);
  ev.setUint16(10, centrals.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + centralSize + 22);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

const workbook = `<workbook xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets><sheet name="Outstanding" sheetId="1" r:id="rId3"/></sheets></workbook>`;
const rels = `<Relationships><Relationship Id="rId3" Type="worksheet" Target="worksheets/data.xml"/></Relationships>`;
const shared = `<sst><si><t>Party Name</t></si><si><t>Bill No</t></si><si><t>Bill Date</t></si><si><t>Pending</t></si><si><r><t>Patel </t></r><r><t>Chemicals &amp; Co</t></r></si></sst>`;
const sheet = `<worksheet><sheetData>
  <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="s"><v>2</v></c><c r="D1" t="s"><v>3</v></c></row>
  <row r="2"><c r="A2" t="s"><v>4</v></c><c r="B2" t="inlineStr"><is><t>INV/101</t></is></c><c r="C2"><v>46022</v></c><c r="D2"><v>125000.5</v></c></row>
  <row r="4"><c r="A4" t="inlineStr"><is><t>Mehta</t></is></c><c r="D4"><v>9000</v></c></row>
  <row r="5"/>
</sheetData></worksheet>`;

describe("xlsx import (DATA-03)", () => {
  it("reads the first sheet with shared, rich and inline strings, numbers and gaps", async () => {
    const file = zip({ "xl/workbook.xml": workbook, "xl/_rels/workbook.xml.rels": rels, "xl/sharedStrings.xml": shared, "xl/worksheets/data.xml": sheet }, ["xl/workbook.xml"]);
    const rows = await readXlsx(file);
    expect(rows).toEqual([
      ["Party Name", "Bill No", "Bill Date", "Pending"],
      ["Patel Chemicals & Co", "INV/101", "46022", "125000.5"],
      [],
      ["Mehta", "", "", "9000"],
    ]);
  });

  it("refuses files that are not spreadsheets", async () => {
    await expect(readXlsx(new TextEncoder().encode("name,amount\nA,1"))).rejects.toThrow();
  });

  it("reads Excel date serials as dates", () => {
    expect(parseImportDate("46023")).toBe("2026-01-01");
    expect(parseImportDate("45657.75")).toBe("2024-12-31");
    expect(parseImportDate("12345")).toBeNull();
  });
});
