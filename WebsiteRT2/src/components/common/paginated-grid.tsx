"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { PageNav } from "@/components/common/page-nav";
import { StaggerGroup } from "@/components/motion/stagger";
import { usePageParam } from "@/hooks/use-page-param";
import { useLenis } from "@/providers/lenis-provider";
import { cn } from "@/lib/utils";

/**
 * A grid of server-rendered cards, a page at a time.
 *
 * The cards are rendered on the server and handed in whole (`items`), so a
 * page turn is instant and needs no request; only the slice shown changes. The
 * page is kept in the address (`usePageParam`) so a reload, a shared link and
 * Back all return to it.
 */
export function PaginatedGrid({
  items,
  pageSize,
  id,
  label,
  className,
}: {
  /** Each already keyed - typically `<StaggerItem key=…>` around a card. */
  items: ReactNode[];
  pageSize: number;
  /** The grid's id: turning a page brings its top into view. */
  id: string;
  /** Names the page navigation ("Album pages"). */
  label: string;
  className?: string;
}) {
  const t = useTranslations("common");
  const { scrollToHash } = useLenis();
  const pageCount = Math.ceil(items.length / pageSize);
  const [page, setPage] = usePageParam(pageCount);

  const first = page * pageSize;
  const shown = items.slice(first, first + pageSize);

  function turn(next: number) {
    setPage(Math.min(pageCount - 1, Math.max(0, next)));
    requestAnimationFrame(() => scrollToHash(`#${id}`));
  }

  return (
    <>
      {/* Keyed by page so each page staggers in, as the first one did. A low
          threshold, so a tall page on a phone is never too big to reveal. */}
      <div id={id}>
        <StaggerGroup key={page} amount={0.05} className={cn(className)}>
          {shown}
        </StaggerGroup>
      </div>

      <PageNav
        page={page}
        pageCount={pageCount}
        onChange={turn}
        label={label}
        summary={t("showing", { from: first + 1, to: first + shown.length, total: items.length })}
        className="mt-10 sm:mt-12"
      />
    </>
  );
}
