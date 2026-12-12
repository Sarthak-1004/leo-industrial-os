/**
 * UPI payment deep link (NPCI UPI linking spec): opens any UPI app with payee, amount and note
 * pre-filled. Amount is in rupees with two decimals.
 */
export function upiLink({ vpa, payeeName, amountPaise, note }: { vpa: string; payeeName: string; amountPaise: number; note: string }): string {
  if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) throw new Error("UPI amount must be positive paise");
  const params = new URLSearchParams({
    pa: vpa,
    pn: payeeName.slice(0, 50),
    am: (amountPaise / 100).toFixed(2),
    cu: "INR",
    tn: note.slice(0, 50),
  });
  // UPI apps expect %20, not "+", for spaces.
  return `upi://pay?${params.toString().replace(/\+/g, "%20")}`;
}
