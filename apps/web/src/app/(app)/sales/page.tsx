import { redirect } from "next/navigation";
import { can, getSession } from "@/lib/auth/session";

/** Opens the first Sales tab this user may see (store and accounts staff see orders, not enquiries). */
export default async function SalesPage() {
  const session = await getSession();
  if (can(session, "enquiries.view")) redirect("/sales/enquiries");
  if (can(session, "quotations.view")) redirect("/sales/quotations");
  if (can(session, "orders.view")) redirect("/sales/orders");
  if (can(session, "inventory.move")) redirect("/sales/items");
  redirect("/sales/enquiries"); // shows the no-access message
}
