import { redirect } from "next/navigation";

export const metadata = { title: "Reports" };

export default function ReportsPage() {
  redirect("/reports/insights");
}
