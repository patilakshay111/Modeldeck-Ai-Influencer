/**
 * HiAPI queue adapter.
 *
 * HiAPI exposes a unified async API for image / video / audio:
 *
 *   POST /v1/tasks       { model, input } → { data: { taskId } }
 *   GET  /v1/tasks/:id   → { data: { status, output, error } }
 *
 * Statuses: queued | handling | archiving | success | fail
 * Terminal output lives in `data.output[]` as { url, type, expireAt }.
 *
 * The request body is produced by the model's own `buildInput`, so this
 * adapter stays a thin, provider-faithful transport — same role as
 * `fal.ts`, just over plain fetch (like `openai.ts`).
 */

import type { CanonicalInput, ModelDefinition } from "../models/registry.js";
import {
  ProviderError,
  type GeneratedAsset,
  type GenerationProvider,
  type ResultBundle,
  type StatusResult,
  type SubmitResult,
} from "./types.js";

const DEFAULT_BASE = "https://api.hiapi.sh";

const HIAPI_STATUS_MAP: Record<string, StatusResult["state"]> = {
  queued: "queued",
  handling: "running",
  archiving: "running",
  success: "completed",
  fail: "failed",
};

type HiApiEnvelope<T> = {
  code?: number;
  message?: string;
  data?: T | null;
  error_code?: string;
};

type HiApiCreateData = {
  taskId?: string;
  task_id?: string;
};

type HiApiOutput = {
  url?: string;
  type?: string;
  expireAt?: number;
  expire_at?: number;
};

type HiApiDetail = {
  taskId?: string;
  model?: string;
  status?: string;
  created?: number;
  completed?: number;
  output?: HiApiOutput[];
  error?: unknown;
};

const readString = (value: unknown): string | null => {
  if (typeof value === "string") return value;
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    for (const key of ["message", "detail", "error", "reason"]) {
      const candidate = record[key];
      if (typeof candidate === "string") return candidate;
    }
  }
  return null;
};

const readErrorMessage = async (response: Response, fallback: string): Promise<string> => {
  try {
    const body = (await response.json()) as HiApiEnvelope<unknown>;
    return (
      readString(body.message) ??
      readString(body.data) ??
      `HiAPI error ${body.code ?? response.status}${body.error_code ? ` (${body.error_code})` : ""}`
    );
  } catch {
    return `${fallback} (HTTP ${response.status})`;
  }
};

const isVideoOutput = (type: string | undefined, url: string): boolean => {
  const t = (type ?? "").toLowerCase();
  if (t.includes("video")) return true;
  if (t === "first_frame" || t.includes("image") || t.includes("audio")) {
    // first_frame is a poster thumbnail for a video; audio is not video.
    if (t.includes("audio")) return false;
    if (t === "first_frame" || t.includes("image")) return false;
  }
  return /\.(mp4|webm|mov)(\?|$)/i.test(url);
};

const collectAssets = (output: HiApiOutput[] | undefined): GeneratedAsset[] => {
  if (!Array.isArray(output)) return [];
  const assets: GeneratedAsset[] = [];
  for (const entry of output) {
    const url = readString(entry?.url);
    if (!url) continue;
    const type = typeof entry?.type === "string" ? entry.type : undefined;
    // first_frame thumbnails ride along with videos; the studio already
    // keeps the poster via the video asset, so skipping keeps the library clean.
    // Keep everything else (image / video / audio cover art).
    assets.push({
      url,
      contentType: null,
      width: null,
      height: null,
      isVideo: isVideoOutput(type, url),
    });
  }
  // Drop poster-only duplicates: if a video and its first_frame both arrive,
  // the video is the canonical asset.
  const hasVideo = assets.some((a) => a.isVideo);
  if (hasVideo && assets.length > 1) {
    const withoutPoster = assets.filter(
      (a) => a.isVideo || !/first_frame|poster|thumb/i.test(a.url),
    );
    if (withoutPoster.length > 0) return withoutPoster;
  }
  return assets;
};

export class HiApiProvider implements GenerationProvider {
  readonly id = "hiapi" as const;
  readonly configured: boolean;
  private readonly apiKey: string | undefined;
  private readonly baseUrl: string;
  private readonly resolveLocalFile:
    | ((url: string) => string | null)
    | undefined;

  constructor(
    apiKey: string | undefined,
    baseUrl?: string,
    resolveLocalFile?: (url: string) => string | null,
  ) {
    this.apiKey = apiKey;
    this.configured = Boolean(apiKey);
    this.baseUrl = (baseUrl ?? DEFAULT_BASE).replace(/\/+$/, "");
    this.resolveLocalFile = resolveLocalFile;
  }

  private headers(): Record<string, string> {
    if (!this.apiKey) {
      throw new ProviderError("HiAPI is not configured on this host. Set HIAPI_KEY.", {
        retryable: false,
      });
    }
    return {
      authorization: `Bearer ${this.apiKey}`,
      "content-type": "application/json",
    };
  }

  private isLocalUrl(value: string): boolean {
    if (value.startsWith("/")) return true;
    try {
      const host = new URL(value).hostname.toLowerCase();
      return (
        host === "localhost" ||
        host === "127.0.0.1" ||
        host === "::1" ||
        /^10\./.test(host) ||
        /^192\.168\./.test(host) ||
        /^172\.(1[6-9]|2\d|3[01])\./.test(host)
      );
    } catch {
      return false;
    }
  }

  /**
   * Replace localhost / site-relative reference URLs with data URIs.
   * HiAPI runs in the cloud and cannot pull files off this host, so local
   * references are inlined. Public URLs pass through untouched. Files the
   * resolver cannot read are left as-is (the provider will fail loudly).
   */
  private inlineLocalImages(input: Record<string, unknown>): void {
    if (!this.resolveLocalFile) return;
    const inline = (value: unknown): unknown => {
      if (typeof value !== "string" || !this.isLocalUrl(value)) return value;
      try {
        return this.resolveLocalFile!(value) ?? value;
      } catch {
        return value;
      }
    };
    for (const key of ["image_input", "image_urls"]) {
      const list = input[key];
      if (Array.isArray(list)) input[key] = list.map(inline);
    }
    if (typeof input["image_url"] === "string") {
      input["image_url"] = inline(input["image_url"]);
    }
  }

  private hasImageField(input: Record<string, unknown>): boolean {
    for (const key of ["image_input", "image_urls"]) {
      const list = input[key];
      if (
        Array.isArray(list) &&
        list.some((entry) => typeof entry === "string" && entry.length > 0)
      ) {
        return true;
      }
    }
    return (
      typeof input["image_url"] === "string" && input["image_url"].length > 0
    );
  }

  private async getDetail(taskId: string, signal?: AbortSignal): Promise<HiApiDetail> {
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}/v1/tasks/${encodeURIComponent(taskId)}`, {
        headers: this.headers(),
        signal,
      });
    } catch (cause) {
      throw new ProviderError(
        cause instanceof Error ? cause.message : "HiAPI status failed.",
        { retryable: true },
      );
    }
    if (!response.ok) {
      throw new ProviderError(await readErrorMessage(response, "HiAPI status failed."), {
        retryable: response.status === 429 || response.status >= 500,
        providerStatus: response.status,
      });
    }
    const envelope = (await response.json()) as HiApiEnvelope<HiApiDetail>;
    if (envelope.code !== undefined && envelope.code !== 200) {
      throw new ProviderError(
        envelope.message ?? `HiAPI returned code ${envelope.code}.`,
        { retryable: envelope.code === 429 || envelope.code >= 500 },
      );
    }
    if (!envelope.data || typeof envelope.data !== "object") {
      throw new ProviderError("HiAPI returned no task detail.", { retryable: true });
    }
    return envelope.data;
  }

  async submit(
    model: ModelDefinition,
    input: CanonicalInput,
    signal?: AbortSignal,
  ): Promise<SubmitResult> {
    if (!this.configured) {
      throw new ProviderError("HiAPI is not configured on this host. Set HIAPI_KEY.", {
        retryable: false,
      });
    }
    // HiAPI validates `input` strictly per model (fixed-1K routes like
    // Nano-Banana-2-Lite reject `resolution`, others reject `seed`, ...).
    // Our builders send the common fields; when HiAPI names the offenders
    // ("additional properties 'resolution' not allowed"), drop exactly
    // those keys and resubmit. Aspect enums vary per model too (some have
    // no 3:4, some no "auto"): when HiAPI lists the allowed values, swap
    // in the best supported one and resubmit. Bounded attempts; failures
    // are free — only successful generations bill.
    const payload: { model: string; input: Record<string, unknown> } = {
      model: model.upstreamId,
      input: model.buildInput(input),
    };
    // Local references (uploads, template portraits) are unreachable from
    // HiAPI's cloud, so inline them as data URIs before the first attempt.
    this.inlineLocalImages(payload.input);
    // Reference-capable models must keep at least one image field: if
    // strict validation strips all of them, fail loudly instead of
    // generating a stranger's face.
    const wantRefs =
      model.acceptsReferenceImages && (input.images?.length ?? 0) > 0;
    const guardRefs = (): void => {
      if (wantRefs && !this.hasImageField(payload.input)) {
        throw new ProviderError(
          "HiAPI rejected every reference image field for this model, so the character could not be attached. Try a Nano Banana Character model.",
          { retryable: false },
        );
      }
    };
    guardRefs();
    // Aspect fallback order when a model rejects our ratio: keep 3:4
    // whenever offered, then the common stills ratios, then widescreen.
    const ASPECT_PREFERENCE = [
      "3:4",
      "1:1",
      "4:3",
      "3:2",
      "2:3",
      "4:5",
      "5:4",
      "16:9",
      "9:16",
      "21:9",
    ];
    const tryFixAspect = (message: string): boolean => {
      if (!/aspect_ratio/.test(message)) return false;
      const allowed = [
        ...message.matchAll(/'([^']+)'/g),
      ]
        .map((match) => match[1]!)
        .filter(
          (value) =>
            value.includes(":") ||
            value === "auto" ||
            value === "match_input_image",
        );
      if (allowed.length > 0) {
        const current = payload.input["aspect_ratio"];
        if (typeof current === "string" && allowed.includes(current)) {
          return false;
        }
        const pick =
          ASPECT_PREFERENCE.find((value) => allowed.includes(value)) ??
          allowed.find((value) => value !== "match_input_image") ??
          allowed[0];
        if (!pick) return false;
        payload.input["aspect_ratio"] = pick;
        return true;
      }
      if (/missing required/.test(message)) {
        if (payload.input["aspect_ratio"] === "3:4") return false;
        payload.input["aspect_ratio"] = "3:4";
        return true;
      }
      return false;
    };
    let lastMessage = "HiAPI submit failed.";
    for (let attempt = 0; attempt < 4; attempt++) {
      let response: Response;
      try {
        response = await fetch(`${this.baseUrl}/v1/tasks`, {
          method: "POST",
          headers: this.headers(),
          body: JSON.stringify(payload),
          signal,
        });
      } catch (cause) {
        throw new ProviderError(
          cause instanceof Error ? cause.message : "HiAPI submit failed.",
          { retryable: true },
        );
      }
      if (response.ok) {
        const envelope = (await response.json()) as HiApiEnvelope<HiApiCreateData>;
        if (envelope.code !== undefined && envelope.code !== 200) {
          lastMessage = envelope.message ?? `HiAPI returned code ${envelope.code}.`;
          break;
        }
        const taskId = envelope.data?.taskId ?? envelope.data?.task_id;
        if (typeof taskId !== "string" || taskId.length === 0) {
          throw new ProviderError("HiAPI returned no task id.", { retryable: true });
        }
        return { providerJobId: taskId };
      }
      lastMessage = await readErrorMessage(response, "HiAPI submit failed.");
      const retryable = response.status === 429 || response.status >= 500;
      if (retryable) {
        throw new ProviderError(lastMessage, {
          retryable: true,
          providerStatus: response.status,
        });
      }
      if (attempt < 3 && tryFixAspect(lastMessage)) continue;
      if (attempt === 3 || !/additional propert/i.test(lastMessage)) {
        throw new ProviderError(lastMessage, {
          retryable: false,
          providerStatus: response.status,
        });
      }
      const stripped = [...lastMessage.matchAll(/'([^']+)'/g)]
        .map((match) => match[1]!)
        .filter((name) => name in payload.input);
      if (stripped.length === 0) {
        throw new ProviderError(lastMessage, {
          retryable: false,
          providerStatus: response.status,
        });
      }
      for (const name of stripped) delete payload.input[name];
      guardRefs();
    }
    throw new ProviderError(lastMessage, { retryable: false });
  }

  async status(
    _model: ModelDefinition,
    providerJobId: string,
    signal?: AbortSignal,
  ): Promise<StatusResult> {
    if (!this.configured) {
      throw new ProviderError("HiAPI is not configured on this host.");
    }
    const detail = await this.getDetail(providerJobId, signal);
    const raw = String(detail.status ?? "").toLowerCase();
    const state = HIAPI_STATUS_MAP[raw];
    if (!state) {
      return { state: "running", progress: null, error: null, queuePosition: null };
    }
    return {
      state,
      progress: null,
      error: state === "failed" ? (readString(detail.error) ?? "HiAPI reported a failure.") : null,
      queuePosition: null,
    };
  }

  async result(
    _model: ModelDefinition,
    providerJobId: string,
    signal?: AbortSignal,
  ): Promise<ResultBundle> {
    if (!this.configured) {
      throw new ProviderError("HiAPI is not configured on this host.");
    }
    const detail = await this.getDetail(providerJobId, signal);
    const raw = String(detail.status ?? "").toLowerCase();
    if (raw === "fail") {
      throw new ProviderError(readString(detail.error) ?? "HiAPI reported a failure.", {
        retryable: false,
      });
    }
    if (raw !== "success") {
      throw new ProviderError(`HiAPI task is not complete (status "${raw}").`, {
        retryable: true,
      });
    }
    return { assets: collectAssets(detail.output), raw: detail };
  }
}
