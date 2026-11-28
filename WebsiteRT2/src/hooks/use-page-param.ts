"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Fired when `setPage` changes the address, which `popstate` does not report. */
const CHANGE = "page-param-change";

function subscribe(onChange: () => void) {
  window.addEventListener("popstate", onChange);
  window.addEventListener(CHANGE, onChange);
  return () => {
    window.removeEventListener("popstate", onChange);
    window.removeEventListener(CHANGE, onChange);
  };
}

const readParam = () => new URLSearchParams(window.location.search).get("page");

/**
 * Which page of a paginated list is showing, kept in the address as `?page=N`.
 *
 * In the address rather than in component state so the page survives what a
 * reader does next: a reload, a shared link, and above all Back - opening an
 * album from page 2 and coming back has to return to page 2, at the same place,
 * and the scroll restoration (`LenisProvider`) keys positions by path *and*
 * query for exactly that.
 *
 * Replaced, not pushed: turning a page is not a navigation, so Back still
 * leaves the list rather than stepping back through its pages.
 *
 * The server renders the first page (it has no address to read); the browser
 * switches to the right one straight after hydration.
 */
export function usePageParam(pageCount: number): [number, (page: number) => void] {
  const raw = useSyncExternalStore(subscribe, readParam, () => null);
  const parsed = Number.parseInt(raw ?? "1", 10) - 1;
  const page = Number.isFinite(parsed) ? Math.min(Math.max(parsed, 0), Math.max(pageCount - 1, 0)) : 0;

  const setPage = useCallback((next: number) => {
    const url = new URL(window.location.href);
    if (next <= 0) url.searchParams.delete("page");
    else url.searchParams.set("page", String(next + 1));
    window.history.replaceState(window.history.state, "", url);
    window.dispatchEvent(new Event(CHANGE));
  }, []);

  return [page, setPage];
}
