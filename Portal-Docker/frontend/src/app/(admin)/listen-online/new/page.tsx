"use client";

import { DownloadForm } from "../../downloads/download-form";

export default function NewRecordingPage() {
  return <DownloadForm presetCategory="sermon" returnTo="/listen-online" />;
}
