import { callConnector, json, readRequest, UUID } from "../../../shared";

const KINDS = ["ledgers", "bills", "receipts", "suppliers", "credit_notes", "stock_items"];

/** Upload one chunk (≤ 2,000 records). Re-sending the same chunk is harmless. */
export async function POST(request: Request, { params }: RouteContext<"/api/connector/v1/runs/[id]/chunks">) {
  const req = await readRequest(request);
  if (req instanceof Response) return req;
  const { id } = await params;
  const { kind, chunk_no: chunkNo, items } = req.body;
  if (!UUID.test(id) || !KINDS.includes(String(kind)) || !Number.isInteger(chunkNo) || !Array.isArray(items) || items.length > 2000) {
    return json({ error: "invalid chunk" }, 400);
  }
  return callConnector("connector_put_chunk", { p_key: req.key, p_run: id, p_kind: kind, p_chunk_no: chunkNo, p_items: items });
}
