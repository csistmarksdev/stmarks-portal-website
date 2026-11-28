"use client";

import type { DownloadFile, WithStatus } from "@portal/shared";

import { ResourceListPage } from "@/components/admin/resource-list-page";
import { formatDate } from "@/lib/utils";

/**
 * Listen online - the church's recorded sermons.
 *
 * A focused view of Downloads in the `sermon` category rather than a
 * collection of its own: a recording is a file the congregation can play or
 * take away, which is exactly what a download is, and keeping it there means
 * one API, one approval flow and one place on the website. This page lists
 * only the recordings and opens the download form already set to "Sermon",
 * where the file picker offers audio.
 */
export default function ListenOnlinePage() {
  return (
    <ResourceListPage<WithStatus<DownloadFile>>
      title="Listen online"
      eyebrow="Sermons"
      description="Recorded sermons and messages. Upload an MP3 or M4A recording, give it a title and the date it was preached, and it appears under Sermons on the website with a player."
      apiPath="/admin/downloads"
      query={{ category: "sermon" }}
      routeBase="/listen-online"
      label="Recording"
      searchPlaceholder="Search recordings…"
      emptyTitle="No recordings yet"
      emptyHint="Upload last Sunday's sermon to share it with anyone who could not be there."
      columns={[
        {
          key: "title",
          header: "Title",
          render: (file) => <span className="font-medium">{file.title.en}</span>,
        },
        {
          key: "format",
          header: "Recording",
          render: (file) => `${file.format} · ${file.size}`,
        },
        {
          key: "publishedAt",
          header: "Preached",
          render: (file) => formatDate(file.publishedAt),
        },
      ]}
    />
  );
}
