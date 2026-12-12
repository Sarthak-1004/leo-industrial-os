import type { Tone } from "@/components/ui/badge";

export const quoteTone = (s: string): Tone =>
  s === "accepted" ? "success" : s === "sent" ? "info" : s === "rejected" || s === "expired" ? "danger" : s === "draft" ? "warning" : "neutral";

export const orderTone = (s: string): Tone =>
  s === "completed" || s === "dispatched" ? "success" : s === "cancelled" ? "danger" : s === "on_hold" || s === "draft" ? "warning" : "info";
