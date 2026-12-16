import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { AssetCaption } from "../components/AssetCaption";

interface LibraryAsset {
  url: string;
  contentType: string | null;
  isVideo: boolean;
  modelKey: string;
  displayName?: string;
  provider?: string;
  prompt: string;
  jobId: string;
  createdAt: number;
}

export const LibraryPage = () => {
  const [assets, setAssets] = useState<LibraryAsset[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const { assets: list } = await api.library();
        setAssets(list);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load the library.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <main className="page">
      <h1>Library</h1>
      <p className="muted">Everything you have generated on this account.</p>
      {error ? <p className="error">{error}</p> : null}
      {loading ? (
        <div className="results" aria-hidden="true">
          {Array.from({ length: 8 }).map((_, index) => (
            <div key={index} className="skel" style={{ aspectRatio: "1" }} />
          ))}
        </div>
      ) : (
        <div className="results">
          {assets.map((asset) => (
            <figure key={`${asset.jobId}-${asset.url}`} className="result">
              {asset.isVideo ? (
                <video src={asset.url} controls playsInline />
              ) : (
                <img src={asset.url} alt={asset.prompt} />
              )}
              <AssetCaption
                displayName={asset.displayName}
                modelKey={asset.modelKey}
                provider={asset.provider}
                prompt={asset.prompt}
                url={asset.url}
              />
            </figure>
          ))}
          {assets.length === 0 && !error ? (
            <p className="muted empty">
              Nothing here yet. <Link to="/studio">Generate your first image</Link> or{" "}
              <Link to="/templates">claim a ready-made look</Link>.
            </p>
          ) : null}
        </div>
      )}
    </main>
  );
};
