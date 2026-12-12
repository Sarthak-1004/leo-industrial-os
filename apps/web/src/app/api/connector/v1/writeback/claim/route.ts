import { callConnector, readRequest } from "../../shared";

/** TALLY-10: approved vouchers for the connector to post (empty unless write-back is enabled). */
export async function POST(request: Request) {
  const req = await readRequest(request);
  if (req instanceof Response) return req;
  const limit = Math.min(Math.max(Number(req.body.limit) || 20, 1), 50);
  return callConnector("connector_claim_writebacks", { p_key: req.key, p_limit: limit }, (data) => ({ items: data ?? [] }));
}
