"use client";

import type { ComponentProps, MouseEvent } from "react";

import { Link } from "@/i18n/navigation";
import { PREVIOUS_PAGE } from "@/providers/lenis-provider";

/**
 * A "Back to …" link that really goes back when it can.
 *
 * A detail page's back link points at a chapter - "/#sermons", "/#gallery" -
 * and followed as a link it lands at the *start* of that chapter. But a reader
 * who opened the third album on the second row expects to be put back on that
 * row. So when the page they came from is the one this link points to, the
 * click is a history Back instead, and `LenisProvider` restores the exact
 * offset. Arriving any other way (a shared link, a new tab) it is the plain
 * link it always was.
 */
export function BackLink({ onClick, ...props }: ComponentProps<typeof Link>) {
  function handleClick(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
      return;
    }
    try {
      const target = new URL(event.currentTarget.href, window.location.href);
      const previous = sessionStorage.getItem(PREVIOUS_PAGE);
      if (previous !== null && previous === target.pathname && window.history.length > 1) {
        event.preventDefault();
        window.history.back();
      }
    } catch {
      /* fall through to the link */
    }
  }

  return <Link {...props} data-back-link="" onClick={handleClick} />;
}
