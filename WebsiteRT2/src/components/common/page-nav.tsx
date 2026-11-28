"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useTranslations } from "next-intl";

import { cn } from "@/lib/utils";

/** The page buttons to draw: all of them when few, else the ends and neighbours. */
function pageList(current: number, count: number): (number | "gap")[] {
  if (count <= 7) return Array.from({ length: count }, (_, i) => i);
  const keep = new Set([0, count - 1, current - 1, current, current + 1]);
  const out: (number | "gap")[] = [];
  for (let i = 0; i < count; i++) {
    if (keep.has(i)) out.push(i);
    else if (out[out.length - 1] !== "gap") out.push("gap");
  }
  return out;
}

const ROUND =
  "grid size-10 place-items-center rounded-full text-[var(--foreground)] ring-1 ring-[var(--border)] transition-colors hover:bg-[var(--surface-muted)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--primary)]";

/**
 * Previous · 1 2 3 … · Next, and a line saying what is showing.
 *
 * Shared by the album archive and the photographs inside an album, so turning
 * a page looks and behaves the same everywhere. Draws nothing for one page.
 */
export function PageNav({
  page,
  pageCount,
  onChange,
  label,
  summary,
  className,
}: {
  /** Zero-based. */
  page: number;
  pageCount: number;
  onChange: (page: number) => void;
  /** Names the navigation for assistive tech ("Album pages"). */
  label: string;
  /** "1–9 of 16 albums" - already in the reader's language. */
  summary?: string;
  className?: string;
}) {
  const t = useTranslations("common");
  if (pageCount <= 1) return null;

  return (
    <nav aria-label={label} className={cn("flex flex-col items-center gap-4", className)}>
      <div className="flex flex-wrap items-center justify-center gap-1.5 sm:gap-2">
        <button
          type="button"
          onClick={() => onChange(page - 1)}
          disabled={page === 0}
          aria-label={t("previousPage")}
          className={cn(ROUND, "disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent")}
        >
          <ChevronLeft aria-hidden className="size-4" />
        </button>

        {pageList(page, pageCount).map((item, i) =>
          item === "gap" ? (
            <span key={`gap-${i}`} aria-hidden className="px-1 text-[var(--muted-foreground)]">
              …
            </span>
          ) : (
            <button
              key={item}
              type="button"
              onClick={() => onChange(item)}
              aria-label={t("pageNumber", { page: item + 1 })}
              aria-current={item === page ? "page" : undefined}
              className={cn(
                ROUND,
                "numeric text-sm font-medium tabular-nums",
                item === page && "bg-[var(--primary)] text-white ring-transparent hover:bg-[var(--primary)]",
              )}
            >
              {item + 1}
            </button>
          ),
        )}

        <button
          type="button"
          onClick={() => onChange(page + 1)}
          disabled={page === pageCount - 1}
          aria-label={t("nextPage")}
          className={cn(ROUND, "disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent")}
        >
          <ChevronRight aria-hidden className="size-4" />
        </button>
      </div>

      {summary ? (
        <p aria-live="polite" className="numeric text-sm tabular-nums text-[var(--muted-foreground)]">
          {summary}
        </p>
      ) : null}
    </nav>
  );
}
