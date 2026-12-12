"use client";

import { useEffect, useState } from "react";
import { Icon } from "@/components/ui/icon";
import { fill } from "@/i18n/config";
import { formatINR } from "@/lib/format";
import { type Credit, fetchCredit } from "@/lib/sales/actions";

/** CRED-02: warns while quoting or ordering for a customer over limit or long overdue. */
export function CreditWarning({ customerId, customerName, labels }: {
  customerId: string | null;
  customerName: string;
  labels: { creditWarning: string; overLimit: string };
}) {
  const [credit, setCredit] = useState<Credit | null>(null);
  useEffect(() => {
    let live = true;
    if (customerId) fetchCredit(customerId).then((c) => live && setCredit(c));
    return () => {
      live = false;
    };
  }, [customerId]);
  if (!customerId || !credit || (!credit.overdue_too_long && !credit.over_limit)) return null;
  return (
    <p role="alert" className="flex items-start gap-sm rounded-md bg-warning-tint px-md py-sm text-label-md text-warning-text">
      <Icon name="warning" className="text-[18px]" />
      <span>
        {credit.overdue_too_long && fill(labels.creditWarning, { customer: customerName, overdue: formatINR(credit.overdue_paise), days: credit.oldest_days })}
        {credit.over_limit && credit.limit_paise !== null && ` ${fill(labels.overLimit, { outstanding: formatINR(credit.outstanding_paise), limit: formatINR(credit.limit_paise) })}`}
      </span>
    </p>
  );
}
