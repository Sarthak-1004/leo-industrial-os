import Link from "next/link";
import { Suspense } from "react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Icon } from "@/components/ui/icon";
import { PageSkeleton } from "@/components/ui/page-skeleton";
import { getTranslator } from "@/i18n/server";
import { getSession } from "@/lib/auth/session";
import { globalSearch, hitHref, SEARCH_TYPES, type SearchHit } from "@/lib/data/search";

export const metadata = { title: "Search" };

type Props = { searchParams: Promise<{ q?: string }> };

export default function SearchPage({ searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <SearchContent searchParams={searchParams} />
    </Suspense>
  );
}

async function SearchContent({ searchParams }: Props) {
  const [{ t }, session, params] = await Promise.all([getTranslator(), getSession(), searchParams]);
  const q = (params.q ?? "").trim().slice(0, 80);
  const hits = q.length >= 2 ? await globalSearch(session, q) : [];
  const groups = SEARCH_TYPES.map((type) => ({
    type,
    hits: hits.filter((h) => h.type === type),
  })).filter((g) => g.hits.length > 0);

  return (
    <>
      <h1 className="text-headline-lg">{t("search.title")}</h1>
      <form action="/search" method="get" role="search" className="flex gap-sm">
        <label className="flex flex-1 items-center gap-sm rounded-md border border-border bg-surface px-sm focus-within:border-kesarix-orange">
          <Icon name="search" className="text-[20px] text-text-muted" />
          <span className="sr-only">{t("search.placeholder")}</span>
          <input
            type="search"
            name="q"
            defaultValue={q}
            maxLength={80}
            autoFocus
            placeholder={t("search.placeholder")}
            className="min-h-11 flex-1 border-0 bg-transparent p-0 text-body-md outline-none placeholder:text-text-muted"
          />
        </label>
        <Button type="submit" variant="primary" className="min-h-11">
          {t("search.submit")}
        </Button>
      </form>
      {q.length < 2 ? (
        <p className="text-body-sm text-text-muted">{t("search.hint")}</p>
      ) : groups.length === 0 ? (
        <p className="rounded-card border border-border bg-surface p-md text-body-sm text-text-muted">
          {t("search.none", { q })}
        </p>
      ) : (
        groups.map((g) => (
          <section key={g.type} className="flex flex-col gap-sm">
            <h2 className="text-title-md">{t(`search.types.${g.type}`)}</h2>
            <Card className="p-0">
              <ul className="divide-y divide-border">
                {g.hits.map((hit) => (
                  <HitRow key={`${hit.type}-${hit.id}-${hit.title}`} hit={hit} />
                ))}
              </ul>
            </Card>
          </section>
        ))
      )}
    </>
  );
}

function HitRow({ hit }: { hit: SearchHit }) {
  return (
    <li>
      <Link href={hitHref(hit)} className="flex min-h-12 items-center gap-md px-md py-sm hover:bg-surface-subtle">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate text-body-md">{hit.title}</span>
          {hit.subtitle && <span className="truncate text-body-sm text-text-muted">{hit.subtitle}</span>}
        </span>
        <Icon name="chevron_right" className="text-[20px] text-text-muted" />
      </Link>
    </li>
  );
}
