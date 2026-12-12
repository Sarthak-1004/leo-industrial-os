import type { Session } from "@/lib/auth/session";
import type { Supplier } from "@/lib/data/operate";
import type { SupplierOption } from "./po-form";

export const supplierOptions = (session: Session, suppliers: Supplier[]): SupplierOption[] =>
  suppliers.map((s) => ({
    id: s.id,
    name: s.name,
    city: s.city,
    interstate: Boolean(session.tenant.state_code && s.stateCode && s.stateCode !== session.tenant.state_code),
  }));
