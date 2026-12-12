"use client";

import Link from "next/link";
import { useActionState, useRef } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { FormError, inputClass } from "@/components/ui/field";
import { Icon } from "@/components/ui/icon";
import type { Messages } from "@/i18n/messages/en";
import type { FormState } from "@/lib/auth/actions";
import { formatDay } from "@/lib/format";
import { type AskState, askLeo, rateAnswer } from "@/lib/intelligence/actions";

/** AI-06: ask a question; the answer shows its sources and can be rated (AI-08). */
export function AskForm({ labels }: { labels: Messages["intel"]["ask"] }) {
  const [state, action, pending] = useActionState(askLeo, {} as AskState);
  const input = useRef<HTMLTextAreaElement>(null);
  const examples = [labels.ex1, labels.ex2, labels.ex3, labels.ex4];
  return (
    <div className="flex flex-col gap-md">
      <Card>
        <form action={action} className="flex flex-col gap-sm">
          <label htmlFor="question" className="sr-only">{labels.title}</label>
          <textarea ref={input} id="question" name="question" rows={2} maxLength={500} required defaultValue={state.question ?? ""} placeholder={labels.placeholder} className={inputClass} />
          <div className="flex flex-wrap items-center justify-between gap-sm">
            <div className="flex flex-wrap gap-xs">
              {examples.map((ex) => (
                <button key={ex} type="button" onClick={() => { if (input.current) input.current.value = ex; }} className="rounded-full border border-border px-sm py-xs text-label-md text-text-muted hover:bg-surface-subtle">
                  {ex}
                </button>
              ))}
            </div>
            <Button type="submit" variant="primary" icon="auto_awesome" disabled={pending}>{pending ? labels.thinking : labels.ask}</Button>
          </div>
        </form>
      </Card>
      <FormError message={state.error} />
      {state.answer && (
        <Card className="flex flex-col gap-sm" aria-live="polite">
          {state.basic && <p className="rounded-md bg-info-tint px-sm py-xs text-label-md text-info-text">{labels.basicMode}</p>}
          <p className="whitespace-pre-wrap text-body-md">{state.answer}</p>
          {state.sources && state.sources.length > 0 ? (
            <div>
              <p className="text-label-md text-text-muted">{labels.sources}</p>
              <ul className="flex flex-wrap gap-xs">
                {state.sources.map((s, i) => (
                  <li key={i} className="rounded-md bg-surface-subtle px-sm py-xs text-label-md">
                    {s.href ? <Link href={s.href} className="text-info hover:underline">{s.label}</Link> : s.label}
                    {s.from && s.to && <span className="text-text-muted"> · {s.from === s.to ? formatDay(s.from) : `${formatDay(s.from)} – ${formatDay(s.to)}`}</span>}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="flex items-center gap-xs text-label-md text-warning-text"><Icon name="warning" className="text-[16px]" />{labels.notVerified}</p>
          )}
          <p className="text-label-sm text-text-muted">{labels.disclaimer}</p>
          {state.requestId && <RateAnswer key={state.requestId} requestId={state.requestId} labels={labels} />}
        </Card>
      )}
    </div>
  );
}

function RateAnswer({ requestId, labels }: { requestId: string; labels: Messages["intel"]["ask"] }) {
  const [rating, rate, pending] = useActionState(rateAnswer, {} as FormState);
  if (rating.ok) return <p className="text-label-md text-success-text">{rating.message}</p>;
  return (
    <form action={rate} className="flex gap-sm">
      <input type="hidden" name="requestId" value={requestId} />
      <Button type="submit" name="rating" value="up" icon="thumb_up" disabled={pending}>{labels.helpful}</Button>
      <Button type="submit" name="rating" value="down" icon="thumb_down" disabled={pending}>{labels.notHelpful}</Button>
    </form>
  );
}
