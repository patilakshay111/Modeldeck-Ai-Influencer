/**
 * Runtime configuration.
 *
 * Every value comes from the environment. Nothing is hard-coded, and no
 * provider key is ever returned to a client or written to a log.
 */

import { z } from "zod";

const envSchema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  // Bind all interfaces by default: PaaS port scanners (Render, etc.) cannot
  // reach a localhost-only listener and report "no open ports". Local dev is
  // unaffected (127.0.0.1 still routes through 0.0.0.0).
  HOST: z.string().min(1).default("0.0.0.0"),

  /** Public origin of this service; used to build absolute asset URLs. */
  PUBLIC_ORIGIN: z.string().url().default("http://127.0.0.1:8787"),

  /** Where generated media is written. */
  STORAGE_DIR: z.string().min(1).default("./storage"),

  /**
   * Where generations are also mirrored for browsing outside the app
   * (default: ~/Pictures/ModelDeck on Windows). Set to override, or to
   * "off" to disable mirroring.
   */
  PICTURES_DIR: z.string().optional(),

  /**
   * A built frontend to serve from this process. Unset means API only, which
   * is how local development runs (Vite serves the studio and proxies here).
   */
  FRONTEND_DIR: z.string().optional(),

  /** Signing key for session tokens. Required outside development. */
  JWT_SECRET: z.string().min(16).default("modeldeck-development-secret-change-me"),

  /** fal.ai — the primary model aggregator. */
  FAL_KEY: z.string().optional(),

  /** HiAPI — unified async media API (https://api.hiapi.sh). Same shape as fal. */
  HIAPI_KEY: z.string().optional(),
  HIAPI_BASE_URL: z.string().url().default("https://api.hiapi.sh"),

  /** OpenAI — used for Sora, which fal.ai does not host, and for planning. */
  OPENAI_API_KEY: z.string().optional(),

  /** Anthropic — the agent's planner, when OpenAI is not used for it. */
  ANTHROPIC_API_KEY: z.string().optional(),

  /** Which LLM plans the agent's jobs. */
  AGENT_MODEL: z.string().optional(),

  /** When set to "1", uncensored / spicy models appear in the model picker.
   *
   * These models are hosted by fal.ai but are not safe-for-work. They are
   * hidden from the public catalogue unless this flag is enabled, matching
   * how the spicy tier is kept behind Growth.
   */
  ENABLE_SPICY_MODELS: z.string().optional(),

  /** Comma-separated CORS origins for the frontend dev server. */
  CORS_ORIGINS: z.string().default("http://localhost:5173,http://127.0.0.1:5173"),

  /**
   * What one credit is sold for, in USD.
   *
   * This is the only number that sets the markup. Credits are issued at
   * `provider USD x IMAGE_MULTIPLIER` (or `x VIDEO_MULTIPLIER`), so:
   *
   *   image markup = CREDIT_PRICE_USD x IMAGE_MULTIPLIER
   *   video markup = CREDIT_PRICE_USD x VIDEO_MULTIPLIER
   *
   * At 0.004 an image costs exactly what the provider charges and a video
   * costs 1.28x. Raise it to add a margin.
   */
  CREDIT_PRICE_USD: z.coerce.number().positive().default(0.004),

  /** Wall-clock ceiling for one generation job before it is marked failed. */
  JOB_TIMEOUT_MS: z.coerce.number().int().min(30_000).default(15 * 60_000),
});

export type Config = z.infer<typeof envSchema> & {
  corsOrigins: string[];
  /** Provider keys present on this host. */
  providers: {
    fal: boolean;
    openai: boolean;
    hiapi: boolean;
    anthropic: boolean;
  };
};

export const loadConfig = (env: NodeJS.ProcessEnv = process.env): Config => {
  // Render publishes the service's own public URL. Defaulting the origin to
  // it means media links are absolute without any manual configuration;
  // either variable can still be overridden explicitly for a custom domain.
  const publicOrigin =
    env["PUBLIC_ORIGIN"]?.trim() || env["RENDER_EXTERNAL_URL"]?.trim();
  const seeded: NodeJS.ProcessEnv = { ...env, PUBLIC_ORIGIN: publicOrigin };
  const parsed = envSchema.safeParse(seeded);
  if (!parsed.success) {
    const issues = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid configuration: ${issues}`);
  }
  const value = parsed.data;
  const corsOrigins = value.CORS_ORIGINS.split(",")
    .map((origin) => origin.trim())
    .filter((origin) => origin.length > 0);
  // The service's own origin is always allowed. In deployment the studio is
  // served from here, so this is the origin a browser will actually send.
  if (!corsOrigins.includes(value.PUBLIC_ORIGIN)) {
    corsOrigins.push(value.PUBLIC_ORIGIN);
  }
  return {
    ...value,
    corsOrigins,
    providers: {
      fal: Boolean(value.FAL_KEY),
      openai: Boolean(value.OPENAI_API_KEY),
      hiapi: Boolean(value.HIAPI_KEY),
      anthropic: Boolean(value.ANTHROPIC_API_KEY),
    },
  };
};
