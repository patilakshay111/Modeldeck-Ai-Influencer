/**
 * ModelDeck API server.
 *
 * Boot order: configuration → stores → providers → routes → listen.
 * A provider without a key is still registered; it reports itself as
 * unconfigured and the routes refuse work that needs it, rather than the
 * service failing to start.
 */

import { dirname, extname, join, resolve } from "node:path";
import { homedir } from "node:os";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Fastify from "fastify";
import cors from "@fastify/cors";
import fastifyStatic from "@fastify/static";
import { loadConfig } from "./config.js";
import { loadEnvFile } from "./env.js";
import { UserStore } from "./auth/users.js";
import { JobStore } from "./jobs/store.js";
import { CollectionStore } from "./data/collections.js";
import { CanvasStore } from "./data/canvases.js";
import {
  isSeedableEmail,
  seedCanvasesForUsers,
} from "./data/canvas-presets.js";
import { TemplateStore } from "./data/templates.js";
import { AgentStore } from "./agent/store.js";
import { LocalStorage } from "./storage/local.js";
import { FalProvider } from "./providers/fal.js";
import { HiApiProvider } from "./providers/hiapi.js";
import { OpenAiProvider } from "./providers/openai.js";
import { MODELS } from "./models/registry.js";
import type { GenerationProvider } from "./providers/types.js";
import { authenticate, registerAuthRoutes } from "./routes/auth.js";
import { registerStudioRoutes } from "./routes/studio.js";
import { registerMcpRoutes } from "./routes/mcp.js";
import { registerCanvasRoutes } from "./routes/canvas.js";
import { registerAgentRoutes } from "./routes/agent.js";
import type { AppContext } from "./context.js";

const mimeFor = (ext: string): string => {
  if (ext === ".png") return "image/png";
  if (ext === ".webp") return "image/webp";
  if (ext === ".gif") return "image/gif";
  return "image/jpeg";
};

/**
 * The template catalogue ships with the repository, but the data directory
 * can live on a mounted volume (`STORAGE_DIR/../data`), which starts empty.
 * Copy the shipped catalogue in on first boot so a fresh volume still has
 * the ready-made looks. An existing file is overwritten only when the shipped
 * catalogue is newer (higher `version`), so a deploy that refreshes the
 * portraits reaches volumes seeded by an earlier release. User data lives in
 * the other store files, never in this seed, so overwriting it is safe.
 */
const seedTemplates = (dataRoot: string): void => {
  const target = join(dataRoot, "character-templates.json");
  const shipped = resolve(
    dirname(fileURLToPath(import.meta.url)),
    "..",
    "data",
    "character-templates.json",
  );
  if (!existsSync(shipped)) return;
  if (existsSync(target)) {
    try {
      const current = JSON.parse(readFileSync(target, "utf8")) as { version?: number };
      const next = JSON.parse(readFileSync(shipped, "utf8")) as { version?: number };
      if (
        typeof current.version !== "number" ||
        typeof next.version !== "number" ||
        next.version <= current.version
      ) {
        return;
      }
    } catch {
      return;
    }
  }
  copyFileSync(shipped, target);
};

export const buildApp = async (): Promise<Fastify.FastifyInstance> => {
  // Keys may live in backend/.env. A real environment variable always wins.
  loadEnvFile();
  const config = loadConfig();
  const storageRoot = resolve(process.cwd(), config.STORAGE_DIR);
  const dataRoot = join(storageRoot, "..", "data");
  // The static media root must exist before the plugin registers it.
  mkdirSync(join(storageRoot, "media"), { recursive: true });
  mkdirSync(dataRoot, { recursive: true });
  seedTemplates(dataRoot);

  /**
   * Resolve a local reference image to a data URI for providers that run in
   * the cloud (HiAPI cannot pull localhost or site-relative files off this
   * host). Handles backend `/media/...` uploads and frontend `/assets/...`
   * portraits; public URLs return null and pass through untouched. Paths
   * are jailed to the two roots so `..` segments cannot escape.
   */
  const frontendPublicDir = resolve(process.cwd(), "..", "frontend", "public");
  const inlineLocalFile = (url: string): string | null => {
    const origin = config.PUBLIC_ORIGIN.replace(/\/+$/, "");
    let file: string | null = null;
    if (url.startsWith("/")) {
      file = url.startsWith("/media/")
        ? join(storageRoot, "media", url.slice("/media/".length))
        : join(frontendPublicDir, url);
    } else if (url.startsWith(`${origin}/`)) {
      const rest = url.slice(origin.length);
      if (rest.startsWith("/media/")) {
        file = join(storageRoot, "media", rest.slice("/media/".length));
      } else if (rest.startsWith("/assets/")) {
        file = join(frontendPublicDir, rest);
      } else {
        return null;
      }
    } else {
      return null;
    }
    const roots = [storageRoot, frontendPublicDir];
    if (!roots.some((root) => file!.startsWith(root))) return null;
    if (!existsSync(file)) return null;
    try {
      const bytes = readFileSync(file);
      if (bytes.length === 0 || bytes.length > 8 * 1024 * 1024) return null;
      const mime = mimeFor(extname(file).toLowerCase());
      return `data:${mime};base64,${bytes.toString("base64")}`;
    } catch {
      return null;
    }
  };

  // Generations also land in a user-visible folder (Pictures\ModelDeck on
  // Windows) so finished work is browsable without the app. PICTURES_DIR
  // overrides it; "off" disables mirroring; other platforms get none by
  // default (headless hosts have no Pictures folder to speak of).
  const mirrorDir =
    config.PICTURES_DIR === "off"
      ? undefined
      : config.PICTURES_DIR
        ? resolve(process.cwd(), config.PICTURES_DIR)
        : process.platform === "win32"
          ? join(homedir(), "Pictures", "ModelDeck")
          : undefined;

  const providers = new Map<string, GenerationProvider>([
    ["fal", new FalProvider(config.FAL_KEY)],
    ["hiapi", new HiApiProvider(config.HIAPI_KEY, config.HIAPI_BASE_URL, inlineLocalFile)],
    ["openai", new OpenAiProvider(config.OPENAI_API_KEY)],
  ]);

  const context: AppContext = {
    config,
    users: new UserStore(join(dataRoot, "users.json")),
    jobs: new JobStore(join(dataRoot, "jobs.json")),
    collections: new CollectionStore(join(dataRoot, "collections.json")),
    canvases: new CanvasStore(join(dataRoot, "canvases.json")),
    templates: new TemplateStore(join(dataRoot, "character-templates.json")),
    agent: new AgentStore(join(dataRoot, "agent.json")),
    storage: new LocalStorage(join(storageRoot, "media"), config.PUBLIC_ORIGIN, mirrorDir),
    providers,
    providerFor: (providerId: string) => providers.get(providerId),
  };

  // Seed the preset canvases for existing real accounts (new accounts are
  // seeded at registration). Idempotent: tombstones keep deletes deleted.
  try {
    const usersFile = JSON.parse(
      readFileSync(join(dataRoot, "users.json"), "utf8"),
    ) as { users?: Array<{ id: string; email?: string }> };
    const ids = (usersFile.users ?? [])
      .filter(
        (user) =>
          typeof user.email === "string" && isSeedableEmail(user.email),
      )
      .map((user) => user.id);
    if (ids.length > 0) seedCanvasesForUsers(context.canvases, ids);
  } catch {
    // No users file yet — registration seeds new accounts as they arrive.
  }

  const app = Fastify({
    // Reference images arrive as base64 data URLs (the upload schema allows
    // 12 MB of them), so the default 1 MiB body limit would reject a normal
    // photo before the route ever runs.
    bodyLimit: 16 * 1024 * 1024,
    logger: {
      level: process.env["LOG_LEVEL"] ?? "info",
      redact: [
        "req.headers.authorization",
        "req.headers.cookie",
        "res.headers.set-cookie",
      ],
    },
  });

  await app.register(cors, {
    origin: (origin, callback) => {
      // Never fail the request. A browser sends `Origin` even for same-origin
      // module scripts, so answering with an error turns a normal asset load
      // into a 500. Denying simply omits the CORS headers, which is what
      // actually blocks a foreign origin.
      callback(null, !origin || context.config.corsOrigins.includes(origin));
    },
    credentials: true,
  });

  await app.register(fastifyStatic, {
    root: join(storageRoot, "media"),
    prefix: "/media/",
    decorateReply: false,
  });
  app.addHook("onRequest", async (request, reply) => {
    await authenticate(context, request, reply, () => undefined);
  });

  app.get("/api/health", async () => ({
    ok: true,
    service: "modeldeck",
    providers: context.config.providers,
    models: publicModelCount(),
  }));

  registerAuthRoutes(app, context);
  registerStudioRoutes(app, context);
  registerCanvasRoutes(app, context);
  registerAgentRoutes(app, context);
  registerMcpRoutes(app, context);

  // Serving the built studio from the API host keeps every request
  // same-origin: the client fetches `/api` and `/media` relatively, so a
  // single URL needs no CORS allowance and no proxy in front of it.
  const frontendDir = config.FRONTEND_DIR
    ? resolve(process.cwd(), config.FRONTEND_DIR)
    : null;
  if (frontendDir && existsSync(join(frontendDir, "index.html"))) {
    await app.register(fastifyStatic, {
      root: frontendDir,
      prefix: "/",
      decorateReply: false,
    });
    const shell = readFileSync(join(frontendDir, "index.html"));
    // The studio routes on the client (`/studio`, `/canvas/:id`), so an
    // unknown GET is a deep link, not a missing file. API and media paths
    // still answer 404 rather than handing back HTML.
    app.setNotFoundHandler((request, reply) => {
      const url = request.raw.url ?? "";
      const isApiPath = url.startsWith("/api") || url.startsWith("/media");
      const isRead = request.method === "GET" || request.method === "HEAD";
      if (!isRead || isApiPath) {
        return reply.code(404).send({ error: "not_found" });
      }
      return reply
        .code(200)
        .header("content-type", "text/html; charset=utf-8")
        // The shell names hashed asset files, so it must not be cached.
        .header("cache-control", "no-cache")
        .send(shell);
    });
  }

  return app;
};

const publicModelCount = (): number => MODELS.length;

const start = async (): Promise<void> => {
  const app = await buildApp();
  const { HOST, PORT } = loadConfig();
  try {
    await app.listen({ host: HOST, port: PORT });
    app.log.info(`ModelDeck API listening on http://${HOST}:${PORT}`);
  } catch (cause) {
    app.log.error(cause);
    process.exit(1);
  }
};

const invokedDirectly =
  process.argv[1] !== undefined &&
  /server\.(ts|js)$/.test(process.argv[1] ?? "");

if (invokedDirectly) {
  void start();
}
