"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export function DocumentPreview({ src, format, title }: {
  src: string;
  format: string;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  const [pdfUrl, setPdfUrl] = useState("");
  const [error, setError] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    let objectUrl = "";
    async function load() {
      try {
        const response = await fetch(src, { signal: controller.signal });
        if (!response.ok) throw new Error("File unavailable");
        const blob = await response.blob();
        if (!(await blob.slice(0, 1024).text()).includes("%PDF-")) throw new Error("Invalid PDF");
        if (controller.signal.aborted) return;
        // Uploaded files allow same-origin framing only. Give the viewer a typed local PDF.
        objectUrl = URL.createObjectURL(blob.slice(0, blob.size, "application/pdf"));
        setPdfUrl(objectUrl);
      } catch {
        if (!controller.signal.aborted) setError(true);
      }
    }
    void load();
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [open, src]);

  return (
    <section aria-label="Document preview" className="space-y-3">
      <div className="flex flex-wrap items-center gap-4">
        {format.toLowerCase() === "pdf" && (
          <Button type="button" variant="outline" aria-expanded={open} onClick={() => {
            setError(false);
            setPdfUrl("");
            setOpen(!open);
          }}>
            {open ? "Hide preview" : "Preview PDF"}
          </Button>
        )}
        <a href={src} target="_blank" rel="noopener noreferrer" className="text-sm underline underline-offset-4">
          Open file in new tab
        </a>
      </div>
      {open && (pdfUrl ? (
        <iframe title={`PDF preview: ${title}`} src={pdfUrl} className="h-[65vh] w-full rounded-xl border" />
      ) : (
        <p role="status" className="text-sm text-muted-foreground">
          {error ? "Preview unavailable. Open the file in a new tab to view it." : "Loading PDF preview..."}
        </p>
      ))}
    </section>
  );
}
