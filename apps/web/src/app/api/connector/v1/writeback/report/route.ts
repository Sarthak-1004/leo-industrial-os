import { callConnector, json, readRequest, UUID } from "../../shared";

/** TALLY-10: the result of posting one voucher. */
export async function POST(request: Request) {
  const req = await readRequest(request);
  if (req instanceof Response) return req;
  const id = String(req.body.id ?? "");
  if (!UUID.test(id)) return json({ error: "invalid id" }, 400);
  return callConnector("connector_report_writeback", {
    p_key: req.key,
    p_id: id,
    p_ok: req.body.ok === true,
    p_voucher_number: req.body.voucher_number ? String(req.body.voucher_number).slice(0, 60) : null,
    p_error: req.body.error ? String(req.body.error).slice(0, 500) : null,
  });
}
