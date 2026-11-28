"use client";

import { use } from "react";

import { DownloadForm } from "../../downloads/download-form";

export default function EditRecordingPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = use(params);
  return <DownloadForm id={id} presetCategory="sermon" returnTo="/listen-online" />;
}
