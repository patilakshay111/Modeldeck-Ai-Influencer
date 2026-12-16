import { useEffect, useState } from "react";
import { api, type ModelSummary } from "../lib/api";
import { groupByTask, firstPrice, taskLabel } from "../components/ModelPicker";

export const ModelsPage = () => {
  const [models, setModels] = useState<ModelSummary[]>([]);
  const [providers, setProviders] = useState<Record<string, boolean>>({});
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    void (async () => {
      try {
        const { models: list, providers: available } = await api.models();
        setModels(list);
        setProviders(available);
      } catch (cause) {
        setError(cause instanceof Error ? cause.message : "Could not load models.");
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  return (
    <main className="page">
      <h1>Models</h1>
      <p className="muted">
        Every model is billed at its own cost. No subscription sits between you
        and the provider.
      </p>

      <div className="row">
        {Object.entries(providers).map(([id, ready]) => (
          <span key={id} className={ready ? "chip ok" : "chip off"}>
            {id}: {ready ? "configured" : "no key on this host"}
          </span>
        ))}
      </div>

      {error ? <p className="error">{error}</p> : null}

      {loading ? (
        <div className="table" aria-hidden="true">
          {Array.from({ length: 6 }).map((_, index) => (
            <div key={index} className="table-row">
              <div className="skel" style={{ minHeight: 18 }} />
            </div>
          ))}
        </div>
      ) : null}

      {!loading
        ? groupByTask(models).map(([task, list]) => (
        <section key={task} className="model-section">
          <div className="model-section-head">
            <h2>{taskLabel(task)}</h2>
            <span className="muted small">
              {list.length} model{list.length === 1 ? "" : "s"}
            </span>
          </div>
          <div className="table">
            {list.map((model) => (
              <div key={model.key} className="table-row model-row">
                <span className="model-cell-main">
                  <span
                    className={`model-dot${model.available ? " available" : ""}`}
                    aria-hidden="true"
                  />
                  <span className="model-cell-text">
                    <strong>
                      {model.displayName}
                      <span className={`badge provider-${model.provider}`}>
                        {model.provider}
                      </span>
                      {model.spicy ? (
                        <span className="badge spicy">spicy</span>
                      ) : null}
                    </strong>
                    <small className="mono muted">{model.key}</small>
                  </span>
                </span>
                <span className="model-caps">
                  {model.acceptsPrompt ? (
                    <span className="chip ok">prompt</span>
                  ) : (
                    <span className="chip off">no prompt</span>
                  )}
                  {model.acceptsReferenceImages ? (
                    <span className="chip ok">reference</span>
                  ) : null}
                </span>
                <span className="model-price">
                  {model.available ? (
                    <>
                      <strong>{firstPrice(model)}</strong>
                      <small className="muted">cr</small>
                    </>
                  ) : (
                    <small className="muted">
                      {model.unavailableReason ?? "no key on this host"}
                    </small>
                  )}
                </span>
              </div>
            ))}
          </div>
        </section>
      ))
      : null}
    </main>
  );
};
