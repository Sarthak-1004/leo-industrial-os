import type { FormState } from "@/lib/auth/actions";

/**
 * React resets a form after its action finishes, so a failed submit would wipe what the user typed.
 * Failed actions return the submitted text fields; forms use them as default values.
 */
export function keepSubmitted(formData: FormData, state: FormState): FormState {
  if (state.ok) return state;
  const values: Record<string, string> = {};
  for (const [key, value] of formData.entries()) {
    if (typeof value === "string" && !key.startsWith("$")) values[key] = value;
  }
  return { ...state, values };
}
