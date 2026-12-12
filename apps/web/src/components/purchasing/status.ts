import type { Tone } from "@/components/ui/badge";

export const poTone = (s: string): Tone =>
  s === "received" || s === "closed" ? "success" : s === "cancelled" ? "danger" : s === "draft" ? "warning" : "info";

export const challanTone = (s: string): Tone =>
  s === "closed" ? "success" : s === "cancelled" ? "danger" : s === "partially_returned" ? "warning" : "info";
