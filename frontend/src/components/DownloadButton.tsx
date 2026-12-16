import { useState } from "react";
import { toast } from "./Toast";

/** File extension guessed from a media URL or content type. */
const extensionFor = (url: string): string => {
  const match = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url);
  if (match) return match[1]!.toLowerCase();
  return "png";
};

/** Download a (possibly cross-origin) media URL via blob, so the browser
 *  saves the file instead of navigating to it. Same account, no new deps. */
export const downloadMedia = async (url: string, label: string): Promise<void> => {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Download failed with HTTP ${response.status}.`);
  }
  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  try {
    const safe = label
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    const anchor = document.createElement("a");
    anchor.href = objectUrl;
    anchor.download = `modeldeck-${safe || "media"}-${Date.now().toString(36)}.${extensionFor(url)}`;
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  } finally {
    window.setTimeout(() => URL.revokeObjectURL(objectUrl), 5000);
  }
};

export const DownloadButton = ({ url, label }: { url: string; label: string }) => {
  const [busy, setBusy] = useState(false);
  return (
    <button
      type="button"
      className="outline sm download-btn"
      disabled={busy}
      title="Download this file"
      onClick={(event) => {
        event.stopPropagation();
        void (async () => {
          setBusy(true);
          try {
            await downloadMedia(url, label);
          } catch {
            // Blob fetch can fail cross-origin; opening the file directly
            // still lets the user right-click → Save image as.
            window.open(url, "_blank", "noopener");
            toast("Opened in a new tab — right-click to save it.", "err");
          } finally {
            setBusy(false);
          }
        })();
      }}
    >
      {busy ? "…" : "↓ Download"}
    </button>
  );
};
