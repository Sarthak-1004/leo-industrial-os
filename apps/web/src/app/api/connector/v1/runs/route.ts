import { callConnector, json, readRequest } from "../shared";

/** Start (or resume, with the same run_key) a sync run. */
export async function POST(request: Request) {
  const req = await readRequest(request);
  if (req instanceof Response) return req;
  const runKey = String(req.body.run_key ?? "");
  const company = String(req.body.company ?? "");
  if (!/^[A-Za-z0-9-]{8,64}$/.test(runKey) || !company || company.length > 200) return json({ error: "invalid run" }, 400);
  const response = await callConnector("connector_start_run", {
    p_key: req.key,
    p_run_key: runKey,
    p_company: company,
    p_full: req.body.full === true,
  });
  if (!response.ok) return response;
  return json({ run_id: await response.json() });
}
