import { useState } from "react";
import { DownloadButton } from "./DownloadButton";

/**
 * Caption for a generated asset: which model made it, the prompt that made
 * it, and a download. Collapsed it is one truncated line; "more" expands
 * the full prompt (wrapping) plus the raw model key + provider, so the
 * exact recipe behind an image is always one click away.
 */
export const AssetCaption = ({
  displayName,
  modelKey,
  provider,
  prompt,
  url,
}: {
  displayName?: string;
  modelKey: string;
  provider?: string;
  prompt?: string;
  url: string;
}) => {
  const [open, setOpen] = useState(false);
  const name = displayName || modelKey;
  const full = `${name}${prompt ? ` · ${prompt}` : ""}`;
  const long = full.length > 70;
  return (
    <figcaption className={`result-caption${open ? " open" : ""}`}>
      <div className="result-meta-main">
        <span className="result-text" title={full}>
          <strong>{name}</strong>
          {prompt ? ` · ${prompt}` : ""}
        </span>
        {open ? (
          <span className="result-key">
            {modelKey}
            {provider ? ` · ${provider}` : ""}
          </span>
        ) : null}
      </div>
      <div className="result-actions">
        {long ? (
          <button
            type="button"
            className="ghost sm more-btn"
            onClick={() => setOpen((value) => !value)}
            title={open ? "Show less" : "Show the full prompt and model"}
          >
            {open ? "less" : "more"}
          </button>
        ) : null}
        <DownloadButton url={url} label={prompt || name} />
      </div>
    </figcaption>
  );
};
