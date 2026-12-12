import { callConnector, readRequest } from "../shared";

/** Connector liveness + instructions (company, watermarks, sync requested). */
export async function POST(request: Request) {
  const req = await readRequest(request);
  if (req instanceof Response) return req;
  const companies = Array.isArray(req.body.companies)
    ? req.body.companies.slice(0, 50).map((c) => ({ name: String((c as { name?: unknown })?.name ?? "").slice(0, 200) })).filter((c) => c.name)
    : [];
  return callConnector("connector_heartbeat", {
    p_key: req.key,
    p_info: {
      agent_version: String(req.body.agent_version ?? "").slice(0, 40),
      tally_reachable: req.body.tally_reachable === true,
      companies,
    },
  });
}
