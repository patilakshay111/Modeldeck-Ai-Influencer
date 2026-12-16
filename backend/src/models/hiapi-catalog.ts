/**
 * HiAPI catalog — every HiAPI image + video API id, with HiAPI's own pricing.
 *
 * IDs and rates are taken from HiAPI's pricing catalog (per-image tiers,
 * per-second video tiers), so each entry is billed at what HiAPI charges.
 * Audio / text / 3D models are intentionally absent: ModelDeck's provider
 * contract (`submit → status → result`) serves media tasks, and the text
 * models live behind HiAPI's OpenAI-compatible chat endpoint instead.
 *
 * One row per HiAPI capability id (`model/capability`); the Studio groups
 * them by task and the provider filter separates them from fal.
 */

import type {
  CanonicalInput,
  ImagePriceTable,
  ModelDefinition,
  ModelTask,
  VideoPriceTable,
} from "./registry.js";

type HiApiRow = {
  /** Stable slug used by the API and stored on generated assets. */
  k: string;
  /** Name shown in the picker. */
  n: string;
  /** HiAPI's own model id, e.g. "gpt-image-2.5-flare/text-to-image". */
  id: string;
  t: ModelTask;
  /** Image tier prices [1K, 2K, 4K?], in USD. */
  ip?: [number, number, number?];
  /** Flat image price for every tier, in USD. */
  fp?: number;
  /** Video default (720p-ish) per-second price, in USD. */
  vp?: number;
  v480?: number;
  v768?: number;
  v1080?: number;
  v4k?: number;
  /** Flat per-video price, in USD. */
  vflat?: number;
  /** [base, baseSecs, perSecAfter] for multi-duration flat videos. */
  vbase?: [number, number, number];
  /** True when the model takes reference image(s). */
  refs?: true;
  /** True when the model takes no prompt. */
  np?: true;
  dur?: string[];
  res?: string[];
};

const IMGA = ["auto", "1:1", "16:9", "9:16", "4:3", "3:4"];
const VIDA = ["16:9", "9:16", "1:1"];
const R2 = ["1K", "2K"];
const R3 = ["1K", "2K", "4K"];
const D510 = ["5", "10"];

const compact = (body: Record<string, unknown>): Record<string, unknown> => {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(body)) {
    if (value === undefined || value === null || value === "") continue;
    out[key] = value;
  }
  return out;
};

const t2i = (input: CanonicalInput): Record<string, unknown> => {
  const refs = input.images && input.images.length > 0 ? input.images : undefined;
  return compact({
    prompt: input.prompt,
    // Sent on every entry: strict models drop unknown fields via the
    // provider's strip-and-retry, and reference-capable single-id models
    // (nano family) honour them even on their text-to-image route.
    image_input: refs,
    image_urls: refs,
    // Default aspect is 3:4, not "auto": several image models validate
    // against a fixed enum (no "auto") and reject the whole task without it.
    aspect_ratio: input.aspectRatio ?? "3:4",
    resolution: input.resolution,
    seed: input.seed,
    ...input.extra,
  });
};

const i2i = (input: CanonicalInput): Record<string, unknown> => {
  const refs = input.images && input.images.length > 0 ? input.images : undefined;
  return compact({
    prompt: input.prompt,
    // Field name varies per model family (nano-banana-2 takes
    // `image_input`, the Lite route takes `image_urls`); sending both lets
    // the provider keep whichever the model accepts.
    image_input: refs,
    image_urls: refs,
    aspect_ratio: input.aspectRatio ?? "3:4",
    resolution: input.resolution,
    seed: input.seed,
    ...input.extra,
  });
};

const t2v = (input: CanonicalInput): Record<string, unknown> =>
  compact({
    prompt: input.prompt,
    duration: input.duration,
    aspect_ratio: input.aspectRatio ?? "auto",
    resolution: input.resolution,
    seed: input.seed,
    ...input.extra,
  });

const i2v = (input: CanonicalInput): Record<string, unknown> =>
  compact({
    prompt: input.prompt,
    image_urls: input.images && input.images.length > 0 ? input.images : undefined,
    duration: input.duration,
    aspect_ratio: input.aspectRatio ?? "auto",
    resolution: input.resolution,
    seed: input.seed,
    ...input.extra,
  });

const v2v = (input: CanonicalInput): Record<string, unknown> =>
  compact({
    prompt: input.prompt,
    video_url: input.extra?.["video_url"],
    duration: input.duration,
    ...input.extra,
  });

const up = (input: CanonicalInput): Record<string, unknown> => {
  const refs = input.images && input.images.length > 0 ? input.images : undefined;
  return compact({ image_url: input.images?.[0], image_urls: refs, ...input.extra });
};

const BUILD: Record<ModelTask, (input: CanonicalInput) => Record<string, unknown>> = {
  "text-to-image": t2i,
  "image-to-image": i2i,
  "text-to-video": t2v,
  "image-to-video": i2v,
  "video-to-video": v2v,
  "upscale-image": up,
  "upscale-video": v2v,
  "image-to-text": (input) =>
    compact({ image_url: input.images?.[0], prompt: input.prompt, ...input.extra }),
};

const ROWS: HiApiRow[] = [
  // ── Image: text-to-image ──────────────────────────────────────────────
  { k: "hiapi-gpt-2-5-flare", n: "GPT Image 2.5 Flare", id: "gpt-image-2.5-flare/text-to-image", t: "text-to-image", ip: [0.025, 0.04, 0.06] },
  { k: "hiapi-gpt-2-5-sunburst", n: "GPT Image 2.5 Sunburst", id: "gpt-image-2.5-sunburst/text-to-image", t: "text-to-image", ip: [0.025, 0.04, 0.06] },
  { k: "hiapi-gpt-2-6-flare-text", n: "GPT Image 2.6 Flare", id: "gpt-image-2.6-flare/text-to-image", t: "text-to-image", ip: [0.03, 0.063, 0.095] },
  { k: "hiapi-gpt-2-6-sunburst-text", n: "GPT Image 2.6 Sunburst", id: "gpt-image-2.6-sunburst/text-to-image", t: "text-to-image", ip: [0.03, 0.063, 0.095] },
  { k: "hiapi-gpt-2-text", n: "GPT Image 2", id: "gpt-image-2/text-to-image", t: "text-to-image", ip: [0.03, 0.04, 0.06] },
  { k: "hiapi-flux-3-1-text", n: "FLUX 3.1", id: "flux-3.1/text-to-image", t: "text-to-image", ip: [0.0429, 0.0858, 0.4] },
  { k: "hiapi-flux-3-1-fast-text", n: "FLUX 3.1 Fast", id: "flux-3.1/fast/text-to-image", t: "text-to-image", ip: [0.0215, 0.0572, 0.1572] },
  { k: "hiapi-flux-3-text", n: "FLUX 3 Image", id: "flux-3-image", t: "text-to-image", ip: [0.06, 0.125, 0.75875] },
  { k: "hiapi-flux-3-klein", n: "FLUX 3 Image Klein", id: "flux-3-image-klein", t: "text-to-image", ip: [0.0103, 0.016, 0.0412] },
  { k: "hiapi-flux-3-lora", n: "FLUX 3 Klein LoRA", id: "flux-3-klein-lora", t: "text-to-image", fp: 0.0129 },
  { k: "hiapi-flux-2-text", n: "FLUX.2", id: "flux-2/text-to-image", t: "text-to-image", ip: [0.05, 0.075, 0.125] },
  { k: "hiapi-flux-2-9b-text", n: "FLUX.2 Klein 9B", id: "flux-2-klein-9b/text-to-image", t: "text-to-image", fp: 0.00858 },
  { k: "hiapi-flux-2-4b-text", n: "FLUX.2 Klein 4B", id: "flux-2-klein-4b/text-to-image", t: "text-to-image", ip: [0.00143, 0.00286, 0.00572] },
  { k: "hiapi-flux-schnell", n: "FLUX.1 Schnell", id: "flux-schnell/text-to-image", t: "text-to-image", fp: 0.005 },
  { k: "hiapi-flux-1-1-pro", n: "FLUX 1.1 Pro", id: "flux-1.1-pro", t: "text-to-image", fp: 0.05 },
  { k: "hiapi-nano-3", n: "Nano Banana 3", id: "nano-banana-3", t: "text-to-image", ip: [0.0286, 0.0429, 0.0643] },
  { k: "hiapi-nano-pro", n: "Nano Banana Pro", id: "nano-banana-pro", t: "text-to-image", ip: [0.0285, 0.0285, 0.05] },
  { k: "hiapi-nano-2", n: "Nano Banana 2", id: "nano-banana-2", t: "text-to-image", ip: [0.018, 0.0285, 0.043] },
  { k: "hiapi-nano", n: "Nano Banana", id: "gemini-nano-banana-2.1", t: "text-to-image", ip: [0.011, 0.018, 0.029] },
  { k: "hiapi-nano-2-lite", n: "Nano Banana 2 Lite", id: "Nano-Banana-2-Lite", t: "text-to-image", fp: 0.033 },
  { k: "hiapi-nano-classic", n: "Nano Banana Classic", id: "nano-banana", t: "text-to-image", fp: 0.021 },
  { k: "hiapi-hunyuan-3", n: "Hunyuan Image 3.0", id: "hunyuan-image-3.0/text-to-image", t: "text-to-image", fp: 0.1498 },
  { k: "hiapi-mai-flash-text", n: "MAI Image 2.7 Flash", id: "mai-image-2.7/flash/text-to-image", t: "text-to-image", ip: [0.0149, 0.0594] },
  { k: "hiapi-mai-text", n: "MAI Image 2.7", id: "mai-image-2.7/text-to-image", t: "text-to-image", ip: [0.0504, 0.2013] },
  { k: "hiapi-midjourney", n: "Midjourney", id: "midjourney", t: "text-to-image", fp: 0.0644 },
  { k: "hiapi-midjourney-niji", n: "Midjourney Niji", id: "midjourney/niji", t: "text-to-image", fp: 0.0644 },
  { k: "hiapi-minimax-img-text", n: "MiniMax H3 Image", id: "minimax-h3-image/text-to-image", t: "text-to-image", ip: [0.0129, 0.0129, 0.0393] },
  { k: "hiapi-ideogram-46-text", n: "Ideogram 4.6", id: "ideogram-v4.6/text-to-image", t: "text-to-image", fp: 0.0858 },
  { k: "hiapi-ideogram-45-text", n: "Ideogram 4.5", id: "ideogram-v4.5/text-to-image", t: "text-to-image", fp: 0.086 },
  { k: "hiapi-ideogram-4", n: "Ideogram V4", id: "ideogram-v4", t: "text-to-image", fp: 0.1 },
  { k: "hiapi-ideogram-3", n: "Ideogram V3 Character", id: "ideogram-v3-character", t: "text-to-image", fp: 0.13 },
  { k: "hiapi-grok-img-2-text", n: "Grok Imagine Image 2.0", id: "grok-imagine-image-2.0/text-to-image", t: "text-to-image", fp: 0.052 },
  { k: "hiapi-grok-quality-text", n: "Grok Imagine Quality", id: "grok-imagine-quality/text-to-image", t: "text-to-image", ip: [0.07, 0.1] },
  { k: "hiapi-grok-text", n: "Grok Imagine", id: "grok-imagine/text-to-image", t: "text-to-image", fp: 0.03 },
  { k: "hiapi-kling-img-4", n: "Kling Image 4.0", id: "kling-image-4.0", t: "text-to-image", ip: [0.0808, 0.0808, 0.1215] },
  { k: "hiapi-krea-3", n: "Krea 3", id: "krea-3/text-to-image", t: "text-to-image", fp: 0.036 },
  { k: "hiapi-krea-2-turbo", n: "Krea 2 Medium Turbo", id: "krea-2-medium-turbo", t: "text-to-image", fp: 0.0215 },
  { k: "hiapi-muse-img-text", n: "Muse Image 1.0", id: "muse-image-1.0/text-to-image", t: "text-to-image", fp: 0.015 },
  { k: "hiapi-fibo-2-text", n: "FIBO 2.0", id: "fibo-2.0/text-to-image", t: "text-to-image", fp: 0.0572 },
  { k: "hiapi-fibo-1-5-text", n: "FIBO 1.5", id: "fibo-gen-1.5/text-to-image", t: "text-to-image", fp: 0.0575 },
  { k: "hiapi-imagen-4", n: "Imagen 4", id: "imagen-4.0", t: "text-to-image", fp: 0.06 },
  { k: "hiapi-imagen-4-fast", n: "Imagen 4 Fast", id: "imagen-4.0-fast", t: "text-to-image", fp: 0.03 },
  { k: "hiapi-imagen-4-ultra", n: "Imagen 4 Ultra", id: "imagen-4.0-ultra", t: "text-to-image", fp: 0.09 },
  { k: "hiapi-recraft-41", n: "Recraft V4.1", id: "recraft-v4.1/text-to-image", t: "text-to-image", fp: 0.05 },
  { k: "hiapi-recraft-41-flash", n: "Recraft V4.1 Flash", id: "recraft-v4.1-flash/text-to-image", t: "text-to-image", fp: 0.01 },
  { k: "hiapi-qwen-3-text", n: "Qwen Image 3.0", id: "qwen-image-3.0/text-to-image", t: "text-to-image", fp: 0.0358 },
  { k: "hiapi-qwen-3-pro-text", n: "Qwen Image 3.0 Pro", id: "qwen-image-3.0-pro/text-to-image", t: "text-to-image", ip: [0.0497, 0.0993] },
  { k: "hiapi-qwen-2-1-pro", n: "Qwen Image 2.1 Pro", id: "qwen-image-2.1-pro", t: "text-to-image", fp: 0.05 },
  { k: "hiapi-qwen-2-1-turbo", n: "Qwen Image 2.1 Turbo", id: "qwen-image-2.1-turbo", t: "text-to-image", fp: 0.02 },
  { k: "hiapi-qwen-2", n: "Qwen Image 2.0", id: "qwen-image-2.0", t: "text-to-image", fp: 0.0422 },
  { k: "hiapi-qwen-2-pro", n: "Qwen Image 2.0 Pro", id: "qwen-image-2.0-pro", t: "text-to-image", fp: 0.107 },
  { k: "hiapi-wan-27-img", n: "Wan 2.7 Image", id: "wan2.7-image/text-to-image", t: "text-to-image", fp: 0.08 },
  { k: "hiapi-wan-27-img-std", n: "Wan 2.7 Image Standard", id: "wan2.7-image-standard", t: "text-to-image", ip: [0.0345, 0.0345] },
  { k: "hiapi-z-image", n: "Z-Image", id: "z-image", t: "text-to-image", fp: 0.0055 },
  { k: "hiapi-seedream-55", n: "Seedream 5.5", id: "seedream-5.5", t: "text-to-image", ip: [0.0156, 0.0273] },
  { k: "hiapi-seedream-5-flash", n: "Seedream 5.0 Flash", id: "seedream-5.0-flash", t: "text-to-image", fp: 0.025 },
  { k: "hiapi-seedream-5-pro-text", n: "Seedream 5.0 Pro", id: "seedream-5.0-pro/text-to-image", t: "text-to-image", ip: [0.05, 0.1] },
  { k: "hiapi-seedream-5-lite-text", n: "Seedream 5.0 Lite", id: "seedream-5.0-lite/text-to-image", t: "text-to-image", fp: 0.035 },
  { k: "hiapi-seedream-45-text", n: "Seedream 4.5", id: "seedream-4.5/text-to-image", t: "text-to-image", fp: 0.045 },
  // ── Image: image-to-image (edits, ref locked) ───────────────────────────
  { k: "hiapi-gpt-2-5-flare-edit", n: "GPT Image 2.5 Flare Edit", id: "gpt-image-2.5-flare/image-to-image", t: "image-to-image", ip: [0.025, 0.04, 0.06], refs: true },
  { k: "hiapi-gpt-2-5-sunburst-edit", n: "GPT Image 2.5 Sunburst Edit", id: "gpt-image-2.5-sunburst/image-to-image", t: "image-to-image", ip: [0.025, 0.04, 0.06], refs: true },
  { k: "hiapi-gpt-2-6-flare-edit", n: "GPT Image 2.6 Flare Edit", id: "gpt-image-2.6-flare/image-to-image", t: "image-to-image", ip: [0.03, 0.063, 0.095], refs: true },
  { k: "hiapi-gpt-2-6-sunburst-edit", n: "GPT Image 2.6 Sunburst Edit", id: "gpt-image-2.6-sunburst/image-to-image", t: "image-to-image", ip: [0.03, 0.063, 0.095], refs: true },
  { k: "hiapi-gpt-2-edit", n: "GPT Image 2 Edit", id: "gpt-image-2/image-to-image", t: "image-to-image", ip: [0.03, 0.04, 0.06], refs: true },
  { k: "hiapi-flux-3-1-edit", n: "FLUX 3.1 Edit", id: "flux-3.1/edit-image", t: "image-to-image", ip: [0.0429, 0.0858, 0.4], refs: true },
  { k: "hiapi-flux-3-1-fast-edit", n: "FLUX 3.1 Fast Edit", id: "flux-3.1/fast/edit-image", t: "image-to-image", ip: [0.0215, 0.0572, 0.1572], refs: true },
  { k: "hiapi-hunyuan-edit", n: "Hunyuan Image 3.0 Edit", id: "hunyuan-image-3.0/instruct-edit", t: "image-to-image", fp: 0.1349, refs: true },
  { k: "hiapi-mai-flash-edit", n: "MAI Image 2.7 Flash Edit", id: "mai-image-2.7/flash/edit", t: "image-to-image", ip: [0.0185, 0.074], refs: true },
  { k: "hiapi-mai-edit", n: "MAI Image 2.7 Edit", id: "mai-image-2.7/edit", t: "image-to-image", ip: [0.0621, 0.2481], refs: true },
  { k: "hiapi-minimax-img-edit", n: "MiniMax H3 Image Edit", id: "minimax-h3-image/image-to-image", t: "image-to-image", ip: [0.0129, 0.0129, 0.0393], refs: true },
  { k: "hiapi-ideogram-46-edit", n: "Ideogram 4.6 Edit", id: "ideogram-v4.6/image-to-image", t: "image-to-image", fp: 0.0858, refs: true },
  { k: "hiapi-ideogram-46-precise", n: "Ideogram 4.6 Precise Edit", id: "ideogram-v4.6/precise-edit", t: "image-to-image", fp: 0.0858, refs: true },
  { k: "hiapi-ideogram-45-edit", n: "Ideogram 4.5 Edit", id: "ideogram-v4.5/image-to-image", t: "image-to-image", fp: 0.086, refs: true },
  { k: "hiapi-ideogram-3-edit", n: "Ideogram V3 Character Edit", id: "ideogram-v3-character/edit", t: "image-to-image", fp: 0.13, refs: true },
  { k: "hiapi-grok-img-2-edit", n: "Grok Imagine Image 2.0 Edit", id: "grok-imagine-image-2.0/image-to-image", t: "image-to-image", fp: 0.065, refs: true },
  { k: "hiapi-grok-quality-edit", n: "Grok Imagine Quality Edit", id: "grok-imagine-quality/image-to-image", t: "image-to-image", fp: 0.08, refs: true },
  { k: "hiapi-grok-edit", n: "Grok Imagine Edit", id: "grok-imagine/image-to-image", t: "image-to-image", fp: 0.03, refs: true },
  { k: "hiapi-kontext-max", n: "FLUX.1 Kontext Max", id: "flux-1-kontext-max", t: "image-to-image", fp: 0.0715, refs: true },
  { k: "hiapi-fill-pro", n: "FLUX.1 Fill Pro", id: "flux-1-fill-pro", t: "image-to-image", fp: 0.0715, refs: true },
  { k: "hiapi-tryon", n: "Google Virtual Try-On", id: "google-virtual-try-on", t: "image-to-image", fp: 0.1075, refs: true },
  { k: "hiapi-fashn", n: "FASHN Tryon 1.6", id: "fashn-tryon-1.6", t: "image-to-image", fp: 0.1072, refs: true },
  { k: "hiapi-fibo-2-edit", n: "FIBO 2.0 Edit", id: "fibo-2.0/image-to-image", t: "image-to-image", fp: 0.0572, refs: true },
  { k: "hiapi-fibo-1-5-edit", n: "FIBO 1.5 Edit", id: "fibo-edit-1.5/image-to-image", t: "image-to-image", fp: 0.0575, refs: true },
  { k: "hiapi-bria-eraser", n: "BRIA Eraser", id: "bria-eraser", t: "image-to-image", fp: 0.0575, refs: true, np: true },
  { k: "hiapi-bria-product", n: "BRIA Product Shot", id: "bria-product-shot", t: "image-to-image", fp: 0.0575, refs: true },
  { k: "hiapi-bg-remover", n: "Background Remover", id: "851-labs/background-remover", t: "image-to-image", fp: 0.002, refs: true, np: true },
  { k: "hiapi-flux-2-edit", n: "FLUX.2 Edit", id: "flux-2/image-to-image", t: "image-to-image", ip: [0.035, 0.05], refs: true },
  { k: "hiapi-flux-2-9b-edit", n: "FLUX.2 Klein 9B Edit", id: "flux-2-klein-9b/image-to-image", t: "image-to-image", fp: 0.03143, refs: true },
  { k: "hiapi-flux-2-4b-edit", n: "FLUX.2 Klein 4B Edit", id: "flux-2-klein-4b/image-to-image", t: "image-to-image", ip: [0.00715, 0.00858, 0.01143], refs: true },
  { k: "hiapi-seedream-5-lite-edit", n: "Seedream 5.0 Lite Edit", id: "seedream-5.0-lite/image-to-image", t: "image-to-image", fp: 0.035, refs: true },
  { k: "hiapi-seedream-5-pro-edit", n: "Seedream 5.0 Pro Edit", id: "seedream-5.0-pro/image-to-image", t: "image-to-image", ip: [0.06, 0.1], refs: true },
  { k: "hiapi-seedream-45-edit", n: "Seedream 4.5 Edit", id: "seedream-4.5/image-to-image", t: "image-to-image", fp: 0.045, refs: true },
  // ── Image: character lock (same ids as text entries — these ids take
  // `image_input`, HiAPI's tested identity-lock route for canvas/characters)
  { k: "hiapi-nano-2-edit", n: "Nano Banana 2 Character", id: "nano-banana-2", t: "image-to-image", ip: [0.018, 0.0285, 0.043], refs: true },
  { k: "hiapi-nano-pro-edit", n: "Nano Banana Pro Character", id: "nano-banana-pro", t: "image-to-image", ip: [0.0285, 0.0285, 0.05], refs: true },
  { k: "hiapi-nano-3-edit", n: "Nano Banana 3 Character", id: "nano-banana-3", t: "image-to-image", ip: [0.0286, 0.0429, 0.0643], refs: true },
  { k: "hiapi-nano-edit", n: "Nano Banana Character", id: "gemini-nano-banana-2.1", t: "image-to-image", ip: [0.011, 0.018, 0.029], refs: true },
  { k: "hiapi-qwen-3-edit", n: "Qwen Image 3.0 Edit", id: "qwen-image-3.0/image-to-image", t: "image-to-image", fp: 0.0358, refs: true },
  { k: "hiapi-qwen-3-pro-edit", n: "Qwen Image 3.0 Pro Edit", id: "qwen-image-3.0-pro/image-to-image", t: "image-to-image", ip: [0.0497, 0.0993], refs: true },
  { k: "hiapi-muse-img-edit", n: "Muse Image 1.0 Edit", id: "muse-image-1.0/image-to-image", t: "image-to-image", fp: 0.015, refs: true },
  // ── Image: upscale ────────────────────────────────────────────────────
  { k: "hiapi-upscale-creative", n: "Recraft Creative Upscale", id: "recraft/creative-upscale", t: "upscale-image", fp: 0.3575, refs: true },
  { k: "hiapi-upscale-crisp", n: "Recraft Crisp Upscale", id: "recraft/crisp-upscale", t: "upscale-image", fp: 0.004, refs: true },
  // ── Video: text-to-video ──────────────────────────────────────────────
  { k: "hiapi-seedance-2-text", n: "Seedance 2.0 Text", id: "seedance-2.0", t: "text-to-video", vp: 0.131, v480: 0.059, v1080: 0.323, v4k: 0.642, res: ["480p", "720p", "1080p", "4k"] },
  { k: "hiapi-seedance-2-5-text", n: "Seedance 2.5 Text", id: "seedance-2.5/text-to-video", t: "text-to-video", vp: 0.182, v1080: 0.447, res: ["720p", "1080p"], dur: ["5", "10", "20"] },
  { k: "hiapi-seedance-2-5-flash-text", n: "Seedance 2.5 Flash Text", id: "seedance-2.5-flash/text-to-video", t: "text-to-video", vp: 0.0679, v480: 0.0679, res: ["480p", "720p"] },
  { k: "hiapi-happywan-text", n: "HappyWan Text", id: "happywan/text-to-video", t: "text-to-video", vp: 0.0714, dur: ["2", "5", "10"] },
  { k: "hiapi-happyhorse-1-text", n: "HappyHorse 1.0 Text", id: "happyhorse-1.0", t: "text-to-video", vp: 0.168, v1080: 0.288, res: ["720p", "1080p"] },
  { k: "hiapi-happyhorse-1-1-text", n: "HappyHorse 1.1 Text", id: "happyhorse-1.1/text-to-video", t: "text-to-video", vp: 0.16, v1080: 0.21, res: ["720p", "1080p"] },
  { k: "hiapi-grok-1-5-lite-text", n: "Grok Imagine 1.5 Lite Text", id: "grok-imagine-1.5-lite/text-to-video", t: "text-to-video", vp: 0.043, v480: 0.029, v1080: 0.2, res: ["480p", "720p", "1080p"] },
  { k: "hiapi-grok-video-text", n: "Grok Imagine Text", id: "grok-imagine/text-to-video", t: "text-to-video", vp: 0.0214, v480: 0.0114, v1080: 0.05714, res: ["480p", "720p", "1080p"] },
  { k: "hiapi-flux-31-video-text", n: "FLUX 3.1 Video Text", id: "flux-3.1-video/text-to-video", t: "text-to-video", vp: 0.1714 },
  { k: "hiapi-flux-31-video-fast-text", n: "FLUX 3.1 Video Fast Text", id: "flux-3.1-video/fast/text-to-video", t: "text-to-video", vp: 0.1429 },
  { k: "hiapi-flux-3-max-text", n: "FLUX 3 Max Text", id: "flux-3-max/text-to-video", t: "text-to-video", vp: 0.2429, v1080: 0.4143, res: ["720p", "1080p"] },
  { k: "hiapi-kling-4-5-text", n: "Kling 4.5 Preview Text", id: "kling-4.5-preview/text-to-video", t: "text-to-video", vp: 0.0631, v1080: 0.2364, res: ["480p", "1080p"], dur: ["3", "5", "10"] },
  { k: "hiapi-kling-4-text", n: "Kling 4.0 Text", id: "kling-4.0/text-to-video", t: "text-to-video", vp: 0.20357, v1080: 0.30357, res: ["720p", "1080p"] },
  { k: "hiapi-kling-4-flash-text", n: "Kling 4.0 Flash Text", id: "kling-4.0-flash/text-to-video", t: "text-to-video", vp: 0.107, res: ["720p"] },
  { k: "hiapi-kling-3-text", n: "Kling 3.0 Text", id: "kling-3.0/text-to-video", t: "text-to-video", vp: 0.108, v1080: 0.144, v4k: 0.54, res: ["720p", "1080p", "4k"] },
  { k: "hiapi-kling-3-omni-text", n: "Kling 3.0 Omni Text", id: "kling-3.0-omni/text-to-video", t: "text-to-video", vp: 0.108, v1080: 0.144, v4k: 0.54, res: ["720p", "1080p", "4k"] },
  { k: "hiapi-kling-3-turbo-text", n: "Kling 3.0 Turbo Text", id: "kling-3.0-turbo/text-to-video", t: "text-to-video", vp: 0.144, v1080: 0.18, res: ["720p", "1080p"] },
  { k: "hiapi-kling-2-5-text", n: "Kling 2.5 Turbo Text", id: "kling-2.5-turbo/text-to-video", t: "text-to-video", vp: 0.09 },
  { k: "hiapi-minimax-h3max-text", n: "MiniMax H3 Max Text", id: "minimax-h3-max/text-to-video", t: "text-to-video", vp: 0.072, v768: 0.115, v1080: 0.229, res: ["480p", "768p", "1080p"] },
  { k: "hiapi-minimax-lite-text", n: "MiniMax H3 Lite Text", id: "minimax-h3-lite/text-to-video", t: "text-to-video", vp: 0.0358, v480: 0.0358, v768: 0.0572, res: ["480p", "768p"] },
  { k: "hiapi-minimax-turbo-text", n: "MiniMax H3 Max Turbo Text", id: "minimax-h3-max-turbo/text-to-video", t: "text-to-video", vp: 0.0313, v480: 0.0313, v768: 0.05, v1080: 0.1, res: ["480p", "768p", "1080p"] },
  { k: "hiapi-pixverse-6-text", n: "PixVerse V6 Text", id: "pixverse-v6/text-to-video", t: "text-to-video", vp: 0.0645, v1080: 0.129, res: ["720p", "1080p"] },
  { k: "hiapi-pixverse-max-text", n: "PixVerse V6 Max Text", id: "pixverse-v6-max/text-to-video", t: "text-to-video", vp: 0.0559, v1080: 0.1118, res: ["720p", "1080p"] },
  { k: "hiapi-ltx-pro-text", n: "LTX 2.5 Pro Text", id: "ltx-2.5-pro/text-to-video", t: "text-to-video", vp: 0.1715, v1080: 0.2429, res: ["720p", "1080p"] },
  { k: "hiapi-ltx-fast-text", n: "LTX 2.5 Fast Text", id: "ltx-2.5-fast/text-to-video", t: "text-to-video", vp: 0.043, v1080: 0.086, res: ["720p", "1080p"] },
  { k: "hiapi-runway-4-5-text", n: "Runway Gen 4.5 Text", id: "runway-gen-4.5/text-to-video", t: "text-to-video", vp: 0.1715 },
  { k: "hiapi-hailuo-text", n: "Hailuo 2.3 Text", id: "hailuo-2.3/text-to-video", t: "text-to-video", vbase: [0.4, 6, 0.1], dur: ["6", "10"] },
  { k: "hiapi-kandinsky-text", n: "Kandinsky 6.0 Pro Text", id: "kandinsky-6.0-pro/text-to-video", t: "text-to-video", vflat: 1.9286 },
  { k: "hiapi-muse-video-text", n: "Muse Video 1.0 Text", id: "muse-video-1.0/text-to-video", t: "text-to-video", vflat: 0.0336 },
  { k: "hiapi-magi-2-text", n: "MAGI 2 Text", id: "magi-2/text-to-video", t: "text-to-video", vp: 0.08404, dur: ["4", "5", "10"] },
  { k: "hiapi-veo-3-1-text", n: "Veo 3.1 Text", id: "veo-3.1/text-to-video", t: "text-to-video", vp: 0.29, v1080: 0.29, v4k: 0.57, res: ["720p", "1080p", "4k"] },
  { k: "hiapi-veo-fast-text", n: "Veo 3.1 Fast Text", id: "veo-3.1-fast/text-to-video", t: "text-to-video", vp: 0.17, v1080: 0.17, v4k: 0.5, res: ["720p", "1080p", "4k"] },
  { k: "hiapi-veo-lite-text", n: "Veo 3.1 Lite Text", id: "veo-3.1-lite/text-to-video", t: "text-to-video", vp: 0.06, v1080: 0.1, res: ["720p", "1080p"] },
  { k: "hiapi-wan-2-7-text", n: "Wan 2.7 Video Text", id: "wan2.7-video/text-to-video", t: "text-to-video", vp: 0.1, v1080: 0.167, res: ["720p", "1080p"] },
  // ── Video: image-to-video ─────────────────────────────────────────────
  { k: "hiapi-seedance-2", n: "Seedance 2.0", id: "seedance-2.0", t: "image-to-video", vp: 0.131, v480: 0.059, v1080: 0.323, v4k: 0.642, res: ["480p", "720p", "1080p", "4k"], refs: true },
  { k: "hiapi-seedance-2-mini", n: "Seedance 2.0 Mini", id: "seedance-2.0-mini", t: "image-to-video", vp: 0.0382, v480: 0.0177, res: ["480p", "720p"], refs: true },
  { k: "hiapi-seedance-2-fast", n: "Seedance 2.0 Fast", id: "seedance-2.0-fast", t: "image-to-video", vp: 0.09124, v480: 0.04244, res: ["480p", "720p"], refs: true },
  { k: "hiapi-seedance-2-5", n: "Seedance 2.5", id: "seedance-2.5/image-to-video", t: "image-to-video", vp: 0.182, v1080: 0.447, res: ["720p", "1080p"], dur: ["5", "10", "20"], refs: true },
  { k: "hiapi-seedance-2-5-ref", n: "Seedance 2.5 Reference", id: "seedance-2.5/reference-to-video", t: "image-to-video", vp: 0.11, v480: 0.05, v1080: 0.267, res: ["480p", "720p", "1080p"], refs: true },
  { k: "hiapi-seedance-2-5-flash", n: "Seedance 2.5 Flash", id: "seedance-2.5-flash/image-to-video", t: "image-to-video", vp: 0.0679, v480: 0.0679, res: ["480p", "720p"], refs: true },
  { k: "hiapi-seedance-2-5-flash-ref", n: "Seedance 2.5 Flash Reference", id: "seedance-2.5-flash/reference-to-video", t: "image-to-video", vp: 0.0679, v480: 0.0679, res: ["480p", "720p"], refs: true },
  { k: "hiapi-happywan", n: "HappyWan", id: "happywan/image-to-video", t: "image-to-video", vp: 0.0714, dur: ["2", "5", "10"], refs: true },
  { k: "hiapi-happywan-ref", n: "HappyWan Reference", id: "happywan/reference-to-video", t: "image-to-video", vp: 0.0714, dur: ["2", "5", "10"], refs: true },
  { k: "hiapi-happyhorse-1", n: "HappyHorse 1.0", id: "happyhorse-1.0", t: "image-to-video", vp: 0.168, v1080: 0.288, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-happyhorse-1-1", n: "HappyHorse 1.1", id: "happyhorse-1.1/image-to-video", t: "image-to-video", vp: 0.16, v1080: 0.21, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-happyhorse-1-1-ref", n: "HappyHorse 1.1 Reference", id: "happyhorse-1.1/reference-to-video", t: "image-to-video", vp: 0.16, v1080: 0.21, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-grok-1-5", n: "Grok Imagine 1.5", id: "grok-imagine-1.5/image-to-video", t: "image-to-video", vp: 0.0214, v480: 0.0114, v1080: 0.05714, res: ["480p", "720p", "1080p"], refs: true },
  { k: "hiapi-grok-1-5-lite", n: "Grok Imagine 1.5 Lite", id: "grok-imagine-1.5-lite/image-to-video", t: "image-to-video", vp: 0.043, v480: 0.029, v1080: 0.2, res: ["480p", "720p", "1080p"], refs: true },
  { k: "hiapi-grok-video", n: "Grok Imagine Video", id: "grok-imagine/image-to-video", t: "image-to-video", vp: 0.0214, v480: 0.0114, v1080: 0.05714, res: ["480p", "720p", "1080p"], refs: true },
  { k: "hiapi-flux-31-video", n: "FLUX 3.1 Video", id: "flux-3.1-video/image-to-video", t: "image-to-video", vp: 0.1714, refs: true },
  { k: "hiapi-flux-31-video-fast", n: "FLUX 3.1 Video Fast", id: "flux-3.1-video/fast/image-to-video", t: "image-to-video", vp: 0.1429, refs: true },
  { k: "hiapi-flux-31-video-ref", n: "FLUX 3.1 Video Reference", id: "flux-3.1-video/reference-to-video", t: "image-to-video", vp: 0.1857, refs: true },
  { k: "hiapi-flux-31-video-fast-ref", n: "FLUX 3.1 Video Fast Reference", id: "flux-3.1-video/fast/reference-to-video", t: "image-to-video", vp: 0.1571, refs: true },
  { k: "hiapi-flux-3-max", n: "FLUX 3 Max", id: "flux-3-max/image-to-video", t: "image-to-video", vp: 0.2429, v1080: 0.4143, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-flux-3-max-key", n: "FLUX 3 Max Keyframes", id: "flux-3-max/keyframes-to-video", t: "image-to-video", vp: 0.2429, v1080: 0.4143, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-flux-3-video", n: "FLUX 3 Video", id: "flux-3-video", t: "image-to-video", vp: 0.25, v1080: 0.42, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-gemini-omni", n: "Gemini Omni 1.2", id: "gemini-omni-1.2-flash", t: "image-to-video", vp: 0.0343, v1080: 0.0343, v4k: 0.08, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-kling-4-5", n: "Kling 4.5 Preview", id: "kling-4.5-preview/image-to-video", t: "image-to-video", vp: 0.0631, v1080: 0.2364, res: ["480p", "1080p"], dur: ["3", "5", "10"], refs: true },
  { k: "hiapi-kling-4", n: "Kling 4.0", id: "kling-4.0/image-to-video", t: "image-to-video", vp: 0.20357, v1080: 0.30357, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-kling-4-flash", n: "Kling 4.0 Flash", id: "kling-4.0-flash/image-to-video", t: "image-to-video", vp: 0.107, res: ["720p"], refs: true },
  { k: "hiapi-kling-4-flash-ref", n: "Kling 4.0 Flash Reference", id: "kling-4.0-flash/reference-to-video", t: "image-to-video", vp: 0.107, res: ["720p"], refs: true },
  { k: "hiapi-kling-3", n: "Kling 3.0", id: "kling-3.0/image-to-video", t: "image-to-video", vp: 0.108, v1080: 0.144, v4k: 0.54, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-kling-3-omni", n: "Kling 3.0 Omni", id: "kling-3.0-omni/image-to-video", t: "image-to-video", vp: 0.144, v1080: 0.18, v4k: 0.54, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-kling-3-omni-ref", n: "Kling 3.0 Omni Reference", id: "kling-3.0-omni/reference-to-video", t: "image-to-video", vp: 0.108, v1080: 0.144, v4k: 0.54, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-kling-3-turbo", n: "Kling 3.0 Turbo", id: "kling-3.0-turbo/image-to-video", t: "image-to-video", vp: 0.144, v1080: 0.18, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-kling-2-5", n: "Kling 2.5 Turbo", id: "kling-2.5-turbo/image-to-video", t: "image-to-video", vp: 0.09, refs: true },
  { k: "hiapi-minimax-h3max", n: "MiniMax H3 Max", id: "minimax-h3-max/image-to-video", t: "image-to-video", vp: 0.072, v768: 0.115, v1080: 0.229, res: ["480p", "768p", "1080p"], refs: true },
  { k: "hiapi-minimax-max-ref", n: "MiniMax H3 Max Reference", id: "minimax-h3-max/reference-to-video", t: "image-to-video", vp: 0.0714, refs: true },
  { k: "hiapi-minimax-h3", n: "MiniMax H3", id: "minimax-h3", t: "image-to-video", vp: 0.1189, refs: true },
  { k: "hiapi-minimax-lite", n: "MiniMax H3 Lite", id: "minimax-h3-lite/image-to-video", t: "image-to-video", vp: 0.0358, v480: 0.0358, v768: 0.0572, res: ["480p", "768p"], refs: true },
  { k: "hiapi-minimax-lite-ref", n: "MiniMax H3 Lite Reference", id: "minimax-h3-lite/reference-to-video", t: "image-to-video", vp: 0.0358, v480: 0.0358, v768: 0.0572, res: ["480p", "768p"], refs: true },
  { k: "hiapi-minimax-turbo", n: "MiniMax H3 Max Turbo", id: "minimax-h3-max-turbo/image-to-video", t: "image-to-video", vp: 0.0313, v480: 0.0313, v768: 0.05, v1080: 0.1, res: ["480p", "768p", "1080p"], refs: true },
  { k: "hiapi-pixverse-6", n: "PixVerse V6", id: "pixverse-v6/image-to-video", t: "image-to-video", vp: 0.0645, v1080: 0.129, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-pixverse-max", n: "PixVerse V6 Max", id: "pixverse-v6-max/image-to-video", t: "image-to-video", vp: 0.0559, v1080: 0.1118, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-ltx-pro", n: "LTX 2.5 Pro", id: "ltx-2.5-pro/image-to-video", t: "image-to-video", vp: 0.1715, v1080: 0.2429, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-ltx-fast", n: "LTX 2.5 Fast", id: "ltx-2.5-fast/image-to-video", t: "image-to-video", vp: 0.043, v1080: 0.086, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-runway-4-5", n: "Runway Gen 4.5", id: "runway-gen-4.5/image-to-video", t: "image-to-video", vp: 0.1715, refs: true },
  { k: "hiapi-hailuo", n: "Hailuo 2.3", id: "hailuo-2.3/image-to-video", t: "image-to-video", vbase: [0.4, 6, 0.1], dur: ["6", "10"], refs: true },
  { k: "hiapi-hailuo-fast", n: "Hailuo 2.3 Fast", id: "hailuo-2.3-fast/image-to-video", t: "image-to-video", vbase: [0.27, 6, 0.0475], dur: ["6", "10"], refs: true },
  { k: "hiapi-kandinsky", n: "Kandinsky 6.0 Pro", id: "kandinsky-6.0-pro/image-to-video", t: "image-to-video", vflat: 2.0, refs: true },
  { k: "hiapi-muse-video", n: "Muse Video 1.0", id: "muse-video-1.0/image-to-video", t: "image-to-video", vflat: 0.0336, refs: true },
  { k: "hiapi-magi-2", n: "MAGI 2", id: "magi-2/image-to-video", t: "image-to-video", vp: 0.08404, dur: ["4", "5", "10"], refs: true },
  { k: "hiapi-magi-2-ref", n: "MAGI 2 Reference", id: "magi-2/reference-to-video", t: "image-to-video", vp: 0.08404, dur: ["4", "5", "10"], refs: true },
  { k: "hiapi-omnihuman", n: "OmniHuman 2.0", id: "omnihuman-2.0", t: "image-to-video", vp: 0.1, refs: true },
  { k: "hiapi-pvideo-avatar", n: "P-Video 2 Pro Avatar", id: "p-video-2-pro-avatar", t: "image-to-video", vp: 0.0572, v480: 0.0286, v768: 0.0572, v1080: 0.0858, res: ["480p", "768p", "1080p"], refs: true },
  { k: "hiapi-ray", n: "Ray 3.2", id: "ray-3.2/image-to-video", t: "image-to-video", vp: 0.0858, res: ["540p", "720p", "1080p"], refs: true },
  { k: "hiapi-vidu-q3", n: "Vidu Q3", id: "vidu-q3-ad/reference-to-video", t: "image-to-video", vp: 0.149, refs: true },
  { k: "hiapi-vidu-q3-mix", n: "Vidu Q3 Mix", id: "vidu-q3-mix/reference-to-video", t: "image-to-video", vp: 0.1555, refs: true },
  { k: "hiapi-vidu-q4", n: "Vidu Q4 Preview", id: "vidu-q4-preview/image-to-video", t: "image-to-video", vp: 0.109, v1080: 0.1375, v4k: 0.446, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-vidu-q4-ref", n: "Vidu Q4 Preview Reference", id: "vidu-q4-preview/reference-to-video", t: "image-to-video", vp: 0.109, v1080: 0.1375, v4k: 0.446, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-veo-3-1", n: "Veo 3.1", id: "veo-3.1/image-to-video", t: "image-to-video", vp: 0.29, v1080: 0.29, v4k: 0.57, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-veo-fast", n: "Veo 3.1 Fast", id: "veo-3.1-fast/image-to-video", t: "image-to-video", vp: 0.17, v1080: 0.17, v4k: 0.5, res: ["720p", "1080p", "4k"], refs: true },
  { k: "hiapi-veo-lite", n: "Veo 3.1 Lite", id: "veo-3.1-lite/image-to-video", t: "image-to-video", vp: 0.06, v1080: 0.1, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-wan-3", n: "Wan 3.0 Video", id: "wan3.0-video", t: "image-to-video", vp: 0.05, v480: 0.025, v1080: 0.1, res: ["480p", "720p", "1080p"], refs: true },
  { k: "hiapi-wan-3-prime", n: "Wan 3.0 Video Prime", id: "wan3.0-video-prime", t: "image-to-video", vp: 0.09, v480: 0.045, v1080: 0.18, res: ["480p", "720p", "1080p"], refs: true },
  { k: "hiapi-wan-2-7", n: "Wan 2.7 Video", id: "wan2.7-video/image-to-video", t: "image-to-video", vp: 0.1, v1080: 0.167, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-wan-2-6-flash", n: "Wan 2.6 Flash", id: "wan2.6-flash/image-to-video", t: "image-to-video", vp: 0.029, v1080: 0.043, res: ["720p", "1080p"], refs: true },
  { k: "hiapi-heygen-6-image", n: "HeyGen Avatar 6 Turbo", id: "heygen-avatar-6-turbo/image-to-video", t: "image-to-video", vp: 0.0715, res: ["1080p"], refs: true },
  { k: "hiapi-heygen-6-id", n: "HeyGen Avatar 6 Turbo Identity", id: "heygen-avatar-6-turbo/identity-to-video", t: "image-to-video", vp: 0.0715, res: ["1080p"], refs: true },
  { k: "hiapi-heygen-v", n: "HeyGen Avatar V", id: "heygen-avatar-v", t: "image-to-video", vp: 0.15, refs: true },
  // ── Video: video-to-video (edits — pass source via extra.video_url) ───
  { k: "hiapi-happywan-edit", n: "HappyWan Edit", id: "happywan/edit-video", t: "video-to-video", vp: 0.0714, dur: ["2", "5", "10"] },
  { k: "hiapi-happywan-extend", n: "HappyWan Extend", id: "happywan/extend-video", t: "video-to-video", vp: 0.0714, dur: ["2", "5", "10"] },
  { k: "hiapi-gemini-omni-edit", n: "Gemini Omni 1.2 Edit", id: "gemini-omni-1.2-flash/video-edit", t: "video-to-video", vp: 0.0343 },
  { k: "hiapi-kling-3-motion", n: "Kling 3.0 Motion Control", id: "kling-3.0/motion-control", t: "video-to-video", vp: 0.1, v1080: 0.172, res: ["720p", "1080p"] },
  { k: "hiapi-kling-2-6-motion", n: "Kling 2.6 Motion Control", id: "kling-2.6/motion-control", t: "video-to-video", vp: 0.1 },
  { k: "hiapi-kling-3-omni-trans", n: "Kling 3.0 Omni Transformation", id: "kling-3.0-omni/transformation", t: "video-to-video", vp: 0.162, v1080: 0.216, v4k: 0.54, res: ["720p", "1080p", "4k"] },
  { k: "hiapi-ltx-comp", n: "LTX 2.5 Compositing", id: "ltx-2.5/compositing", t: "video-to-video", vp: 0.2858 },
  { k: "hiapi-ltx-shot", n: "LTX 2.5 Shot Edit", id: "ltx-2.5/shot-edit", t: "video-to-video", vflat: 0.1714 },
  { k: "hiapi-ltx-pro-audio", n: "LTX 2.5 Pro Audio", id: "ltx-2.5-pro/audio-to-video", t: "video-to-video", vp: 0.2429 },
  { k: "hiapi-ltx-fast-audio", n: "LTX 2.5 Fast Audio", id: "ltx-2.5-fast/audio-to-video", t: "video-to-video", vp: 0.1858 },
  { k: "hiapi-runway-aleph", n: "Runway Aleph 2 Edit", id: "runway-aleph-2/video-edit", t: "video-to-video", vp: 0.48 },
  { k: "hiapi-wan-2-2-move", n: "Wan 2.2 Animate Move", id: "wan-2.2-animate/move", t: "video-to-video", vp: 0.0893 },
  { k: "hiapi-wan-2-2-replace", n: "Wan 2.2 Animate Replace", id: "wan-2.2-animate/replace", t: "video-to-video", vp: 0.0893, v480: 0.0429, res: ["480p", "720p"] },
  { k: "hiapi-pvideo-replace", n: "P-Video 2 Pro Replace", id: "p-video-2-pro-replace", t: "video-to-video", vp: 0.1429, v480: 0.0715, v768: 0.1429, v1080: 0.1715, res: ["480p", "768p", "1080p"] },
  { k: "hiapi-heygen-6-ref", n: "HeyGen Avatar 6 Turbo Ref Video", id: "heygen-avatar-6-turbo/ref-video-to-video", t: "video-to-video", vp: 0.0715 },
  { k: "hiapi-bria-vrmbg", n: "BRIA Video Background Removal", id: "bria-vrmbg-3/video-background-removal", t: "video-to-video", vp: 0.0715, np: true },
];

const isVideoTask = (t: ModelTask): boolean =>
  t === "text-to-video" ||
  t === "image-to-video" ||
  t === "video-to-video" ||
  t === "upscale-video";

export const HIAPI_MODELS: ModelDefinition[] = ROWS.map((row) => {
  const video = isVideoTask(row.t);
  const image = !video;
  const resolutions = row.res
    ? [...row.res]
    : image
      ? row.ip && row.ip[2] !== undefined
        ? [...R3]
        : [...R2]
      : [];
  let providerUsd: ImagePriceTable | undefined;
  if (row.ip) {
    providerUsd = { "1K": row.ip[0]!, "2K": row.ip[1]! };
    if (row.ip[2] !== undefined) providerUsd["4K"] = row.ip[2];
  } else if (row.fp !== undefined) {
    providerUsd = { "1K": row.fp, "2K": row.fp };
  }
  let providerVideoUsd: VideoPriceTable | undefined;
  if (row.vflat !== undefined) {
    providerVideoUsd = { flat: row.vflat };
  } else if (row.vbase) {
    providerVideoUsd = { base: row.vbase[0], baseSecs: row.vbase[1], perSec: row.vbase[2] };
  } else if (row.vp !== undefined) {
    providerVideoUsd = { perSec: row.vp };
    if (row.v480 !== undefined) providerVideoUsd.perSec480 = row.v480;
    if (row.v768 !== undefined) providerVideoUsd.perSec768 = row.v768;
    if (row.v1080 !== undefined) providerVideoUsd.perSec1080 = row.v1080;
    if (row.v4k !== undefined) providerVideoUsd.perSec4k = row.v4k;
  }
  return {
    key: row.k,
    displayName: `${row.n} (HiAPI)`,
    provider: "hiapi",
    upstreamId: row.id,
    task: row.t,
    available: true,
    providerUsd,
    providerVideoUsd,
    acceptsReferenceImages: row.refs === true,
    acceptsPrompt: row.np !== true,
    aspectRatios: image ? [...IMGA] : [...VIDA],
    resolutions,
    durations: video ? (row.vflat !== undefined ? [] : [...(row.dur ?? D510)]) : [],
    priceIsPerSecond: video,
    buildInput: BUILD[row.t]!,
  } satisfies ModelDefinition;
});
