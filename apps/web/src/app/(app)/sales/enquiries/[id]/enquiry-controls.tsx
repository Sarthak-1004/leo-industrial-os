"use client";

import { useActionState, useState } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Field, FormError, inputClass } from "@/components/ui/field";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import type { Stage } from "@/lib/data/sales";
import { assignEnquiry, convertProspect, logEnquiryFollowUp, moveEnquiry } from "@/lib/sales/actions";

const STAGES: Stage[] = ["new", "contacted", "qualified", "quotation_sent", "negotiation", "on_hold", "won", "lost"];

/** ENQ-02/04: stage change and follow-up logging, both requiring a next date while open. */
export function EnquiryControls({ enquiryId, stage, today, labels, stageLabels }: {
  enquiryId: string;
  stage: Stage;
  today: string;
  labels: Messages["sales"]["enquiries"];
  stageLabels: Messages["sales"]["stages"];
}) {
  const [moveState, moveAction, moving] = useActionState(moveEnquiry, {} as FormState);
  const [fuState, fuAction, logging] = useActionState(logEnquiryFollowUp, {} as FormState);
  const [next, setNext] = useState<Stage>(stage);
  const closed = next === "won" || next === "lost";

  return (
    <div className="grid gap-md lg:grid-cols-2">
      <Card>
        <form action={moveAction} className="flex flex-col gap-sm">
          <input type="hidden" name="enquiryId" value={enquiryId} />
          <h2 className="text-title-md">{labels.move}</h2>
          <Field label={labels.moveTo} name="stage">
            <select name="stage" value={next} onChange={(e) => setNext(e.target.value as Stage)} className={inputClass}>
              {STAGES.map((s) => <option key={s} value={s}>{stageLabels[s]}</option>)}
            </select>
          </Field>
          {next === "lost" && <Field label={labels.lostReason} name="lostReason" required maxLength={500} />}
          {/* Re-opening (from on hold, won or lost) has no follow-up date to keep, so one is required (ENQ-04). */}
          {!closed && next !== "on_hold" && (
            <Field label={labels.nextFollowUp} name="next" type="date" min={today} required={stage === "on_hold" || stage === "won" || stage === "lost"} />
          )}
          <Field label={labels.note} name="note" maxLength={2000} />
          <FormError message={moveState.error} />
          <div><Button type="submit" variant="primary" disabled={moving || (next === stage && stage !== "on_hold")}>{labels.move}</Button></div>
        </form>
      </Card>
      {stage !== "won" && stage !== "lost" && (
        <Card>
          <form action={fuAction} className="flex flex-col gap-sm">
            <input type="hidden" name="enquiryId" value={enquiryId} />
            <h2 className="text-title-md">{labels.followUp}</h2>
            <Field label={labels.followUp} name="kind">
              <select name="kind" defaultValue="call" className={inputClass}>
                {(["call", "meeting", "whatsapp", "email", "note"] as const).map((k) => <option key={k} value={k}>{labels.followUpKinds[k]}</option>)}
              </select>
            </Field>
            <Field label={labels.note} name="note" maxLength={2000} />
            <Field label={labels.nextFollowUp} name="next" type="date" min={today} required={stage !== "on_hold"} />
            <FormError message={fuState.error} />
            <div><Button type="submit" disabled={logging}>{labels.saveFollowUp}</Button></div>
          </form>
        </Card>
      )}
    </div>
  );
}

export function AssignOwner({ enquiryId, ownerId, members, label }: { enquiryId: string; ownerId: string | null; members: { userId: string; name: string }[]; label: string }) {
  const [state, action, pending] = useActionState(assignEnquiry, {} as FormState);
  return (
    <form action={action} className="flex items-center gap-sm">
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <label className="sr-only" htmlFor="owner">{label}</label>
      <select id="owner" name="ownerId" defaultValue={ownerId ?? ""} onChange={(e) => e.currentTarget.form?.requestSubmit()} disabled={pending} className="rounded-md border border-border-strong bg-surface px-sm py-xs text-body-sm">
        {members.map((m) => <option key={m.userId} value={m.userId}>{m.name}</option>)}
      </select>
      <FormError message={state.error} />
    </form>
  );
}

export function ConvertProspect({ enquiryId, label }: { enquiryId: string; label: string }) {
  const [state, action, pending] = useActionState(convertProspect, {} as FormState);
  return (
    <form action={action}>
      <input type="hidden" name="enquiryId" value={enquiryId} />
      <Button type="submit" icon="person_add" disabled={pending}>{label}</Button>
      <FormError message={state.error} />
    </form>
  );
}
