/**
 * MCP tool executor — one implementation shared by every transport.
 *
 * The Streamable-HTTP route (`routes/mcp.ts`) calls `executeTool` in-process.
 * The stdio bridge (`mcp/stdio.ts`) re-implements the same surface over REST
 * so an IDE can spawn it locally without importing the server.
 *
 * Returns plain JSON; the transports wrap it in MCP `content[]` blocks.
 */

import { z } from "zod";
import type { AppContext, User } from "../context.js";
import {
  findModel,
  modelForReferences,
  publicCatalogue,
} from "../models/registry.js";
import { imageTierPrices, priceRun } from "../models/pricing.js";
import { ProviderError } from "../providers/types.js";
import {
  imageByHandle,
  orderedNodeReferences,
} from "../data/canvases.js";
import { fallbackPlan, planCost } from "../agent/store.js";
import { planWithLlm } from "../agent/planner.js";
import { MCP_PROTOCOL_VERSION, MCP_SERVER_NAME, MCP_SERVER_VERSION } from "./catalog.js";

export const SERVER_INFO = {
  name: MCP_SERVER_NAME,
  version: MCP_SERVER_VERSION,
  protocolVersion: MCP_PROTOCOL_VERSION,
};

const generateArgs = z.object({
  modelKey: z.string().min(1),
  prompt: z.string().max(20_000).optional(),
  images: z.array(z.string()).max(8).optional(),
  aspectRatio: z.string().max(32).optional(),
  resolution: z.string().max(32).optional(),
  duration: z.string().max(16).optional(),
  seed: z.number().int().optional(),
  extra: z.record(z.unknown()).optional(),
});

/** Poll the provider once and fold the result into the local job record. */
const pollJob = async (context: AppContext, jobId: string): Promise<void> => {
  const job = context.jobs.get(jobId);
  if (!job || job.state === "completed" || job.state === "failed") return;
  const provider = context.providerFor(job.provider);
  const model = findModel(job.modelKey);
  if (!provider || !model) {
    context.jobs.update(jobId, { state: "failed", error: "Provider unavailable." });
    return;
  }
  try {
    const status = await provider.status(model, job.providerJobId);
    if (status.state === "completed") {
      const bundle = await provider.result(model, job.providerJobId);
      const assets = [];
      for (const asset of bundle.assets) {
        assets.push(await context.storage.copyRemote(asset, job.modelKey));
      }
      const raw = bundle.raw as { kind?: string; bytes?: Buffer; contentType?: string };
      if (raw?.kind === "openai-video-bytes" && raw.bytes) {
        assets.push(
          await context.storage.saveBytes(raw.bytes, raw.contentType ?? "video/mp4", "sora", job.modelKey),
        );
      }
      context.jobs.update(jobId, { state: "completed", assets, error: null });
    } else if (status.state === "failed") {
      context.jobs.update(jobId, {
        state: "failed",
        error: status.error ?? "The provider reported a failure.",
      });
    } else {
      context.jobs.update(jobId, { state: status.state });
    }
  } catch (cause) {
    context.jobs.update(jobId, {
      state: "failed",
      error: cause instanceof Error ? cause.message : "The provider call failed.",
    });
  }
};

const submitGeneration = async (
  context: AppContext,
  user: User,
  args: z.infer<typeof generateArgs>,
) => {
  if (!user.ageAttestedAt) {
    throw new Error("Age attestation required — confirm your age in the studio once, then retry.");
  }
  const model = findModel(args.modelKey);
  if (!model) throw new Error(`Unknown model "${args.modelKey}". Call list_models first.`);
  if (!model.available) {
    throw new Error(model.unavailableReason ?? `Model "${model.displayName}" is unavailable.`);
  }
  const provider = context.providerFor(model.provider);
  if (!provider?.configured) throw new Error(`No ${model.provider} provider key on this host.`);
  if (model.acceptsPrompt && !args.prompt?.trim() && !args.images?.length) {
    throw new Error(`${model.displayName} needs a prompt.`);
  }
  if (model.acceptsReferenceImages && (args.images?.length ?? 0) === 0) {
    throw new Error(`${model.displayName} needs at least one reference image.`);
  }
  // References attached to a text-to-image model run its paired
  // edit/character variant instead (same provider); none → fail loudly.
  const effective = modelForReferences(model, (args.images?.length ?? 0) > 0);
  if ((args.images?.length ?? 0) > 0 && !effective.acceptsReferenceImages) {
    throw new Error(
      `${model.displayName} can't take reference images. Use its Character/edit variant instead.`,
    );
  }
  const price = priceRun(effective, {
    resolution: args.resolution,
    durationSeconds: args.duration ? Number(args.duration) : undefined,
    edit: (args.images?.length ?? 0) > 0,
    referenceCount: args.images?.length ?? 0,
  });
  if (user.balanceMillicredits < price.millicredits) {
    throw new Error(
      `Insufficient credits: need ${price.credits}, have ${user.balanceMillicredits / 1000}.`,
    );
  }
  const submitted = await provider.submit(effective, {
    prompt: args.prompt,
    images: args.images,
    aspectRatio: args.aspectRatio,
    resolution: args.resolution,
    duration: args.duration,
    seed: args.seed,
    extra: args.extra,
  });
  const job = context.jobs.create({
    userId: user.id,
    modelKey: effective.key,
    provider: effective.provider,
    providerJobId: submitted.providerJobId,
    prompt: args.prompt ?? "",
    referenceImages: args.images ?? [],
    costMillicredits: price.millicredits,
  });
  context.users.addBalance(user.id, -price.millicredits);
  return { jobId: job.id, status: job.state, costCredits: price.credits };
};

const modelsWithPrices = (context: AppContext) =>
  publicCatalogue(Boolean(context.config.ENABLE_SPICY_MODELS)).map((entry) => {
    const model = findModel(entry.key);
    if (!model) return entry;
    const seconds = Number(entry.durations[0] ?? 5);
    const representative = priceRun(model, {
      resolution: entry.resolutions[0],
      durationSeconds: model.priceIsPerSecond ? seconds : undefined,
    });
    return {
      ...entry,
      prices: imageTierPrices(model),
      defaultPrice: representative.credits,
      defaultPriceUsd: representative.providerUsd,
    };
  });

export const executeTool = async (
  context: AppContext,
  user: User,
  name: string,
  rawArgs: unknown,
): Promise<unknown> => {
  const args = (rawArgs ?? {}) as Record<string, unknown>;

  switch (name) {
    // ── Catalogue ────────────────────────────────────────────────────
    case "list_models": {
      const task = typeof args["task"] === "string" ? args["task"] : null;
      const search = typeof args["search"] === "string" ? args["search"].toLowerCase() : null;
      let models = modelsWithPrices(context);
      if (task) models = models.filter((m) => m.task === task);
      if (search) {
        models = models.filter(
          (m) =>
            m.key.toLowerCase().includes(search) ||
            m.displayName.toLowerCase().includes(search),
        );
      }
      return { models, count: models.length, providers: context.config.providers };
    }
    case "get_model": {
      const model = findModel(String(args["modelKey"] ?? ""));
      if (!model) throw new Error(`Unknown model "${String(args["modelKey"] ?? "")}".`);
      return {
        ...modelsWithPrices(context).find((m) => m.key === model.key),
        provider: model.provider,
        upstreamId: model.upstreamId,
        acceptsPrompt: model.acceptsPrompt,
        acceptsReferenceImages: model.acceptsReferenceImages,
      };
    }
    case "estimate_cost": {
      const model = findModel(String(args["modelKey"] ?? ""));
      if (!model) throw new Error(`Unknown model "${String(args["modelKey"] ?? "")}".`);
      const images = Array.isArray(args["images"]) ? (args["images"] as string[]) : [];
      const price = priceRun(model, {
        resolution: typeof args["resolution"] === "string" ? args["resolution"] : undefined,
        durationSeconds: args["duration"] ? Number(args["duration"]) : undefined,
        edit: images.length > 0,
        referenceCount: images.length,
      });
      return {
        modelKey: model.key,
        providerUsd: price.providerUsd,
        credits: price.credits,
        yourPriceUsd: Number((price.credits * context.config.CREDIT_PRICE_USD).toFixed(6)),
      };
    }
    // ── Generation ───────────────────────────────────────────────────
    case "generate":
    case "generate_image":
    case "generate_video": {
      const parsed = generateArgs.safeParse(args);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid input.");
      return submitGeneration(context, user, parsed.data);
    }
    case "upscale": {
      const imageUrl = typeof args["imageUrl"] === "string" ? args["imageUrl"] : undefined;
      const videoUrl = typeof args["videoUrl"] === "string" ? args["videoUrl"] : undefined;
      const explicit = typeof args["modelKey"] === "string" ? args["modelKey"] : null;
      const key =
        explicit ?? (videoUrl && !imageUrl ? "topaz-video-upscale" : "topaz-image-upscale");
      return submitGeneration(context, user, {
        modelKey: key,
        images: imageUrl ? [imageUrl] : undefined,
        extra: videoUrl ? { video_url: videoUrl } : undefined,
      });
    }
    case "job_status": {
      const job = context.jobs.getForUser(String(args["jobId"] ?? ""), user.id);
      if (!job) throw new Error("Unknown job.");
      await pollJob(context, job.id);
      const current = context.jobs.get(job.id)!;
      return {
        jobId: current.id,
        status: current.state,
        modelKey: current.modelKey,
        error: current.error,
        output: current.assets,
      };
    }
    case "list_jobs": {
      const limit = Math.min(Math.max(Number(args["limit"] ?? 20), 1), 100);
      return {
        jobs: context.jobs.listForUser(user.id).slice(0, limit).map((job) => ({
          jobId: job.id,
          modelKey: job.modelKey,
          status: job.state,
          prompt: job.prompt,
          createdAt: job.createdAt,
          output: job.assets,
          error: job.error,
        })),
      };
    }
    case "library": {
      const limit = Math.min(Math.max(Number(args["limit"] ?? 50), 1), 200);
      const assets = context.jobs
        .listForUser(user.id)
        .filter((job) => job.state === "completed")
        .flatMap((job) =>
          job.assets.map((asset) => ({
            url: asset.url,
            contentType: asset.contentType,
            isVideo: asset.isVideo,
            modelKey: job.modelKey,
            prompt: job.prompt,
            jobId: job.id,
            createdAt: job.createdAt,
          })),
        )
        .slice(0, limit);
      return { assets, count: assets.length };
    }
    case "credit_balance":
      return {
        balanceMillicredits: user.balanceMillicredits,
        balanceCredits: user.balanceMillicredits / 1000,
      };
    // ── Characters ───────────────────────────────────────────────────
    case "list_characters":
    case "list_avatars":
      return { influencers: context.collections.listInfluencers(user.id) };
    case "get_character": {
      const needle = String(args["idOrHandle"] ?? "").replace(/^@/, "").toLowerCase();
      const found = context.collections
        .listInfluencers(user.id)
        .find((entry) => entry.id === args["idOrHandle"] || entry.handle === needle);
      if (!found) throw new Error("Unknown character. Call list_characters first.");
      return { influencer: found };
    }
    case "create_character": {
      const handle = String(args["handle"] ?? "");
      const image = String(args["image"] ?? "");
      if (!handle.trim() || !image.trim()) throw new Error("handle and image are required.");
      // Optional kit model: must consume the face reference (text picks are
      // upgraded to their edit/character variant, as in the REST route).
      let kitModelKey: string | undefined;
      if (typeof args["kitModel"] === "string" && args["kitModel"].trim()) {
        const picked = findModel(String(args["kitModel"]));
        if (!picked) throw new Error(`Unknown kit model "${String(args["kitModel"])}".`);
        const effective = modelForReferences(picked, true);
        if (!effective.acceptsReferenceImages) {
          throw new Error(
            `${picked.displayName} can't take a face reference. Pick an edit/character model for the kit.`,
          );
        }
        kitModelKey = effective.key;
      }
      try {
        const influencer = context.collections.createInfluencer(user.id, {
          handle,
          name: typeof args["name"] === "string" ? args["name"] : handle,
          description: typeof args["description"] === "string" ? args["description"] : "",
          image,
          kitStatus: "building",
          ...(kitModelKey ? { kitModel: kitModelKey } : {}),
        });
        if (args["buildKit"] !== false) {
          void buildKit(context, influencer.id, user.id, image, kitModelKey);
        }
        return { influencer };
      } catch (cause) {
        throw new Error(cause instanceof Error ? cause.message : "Could not save.");
      }
    }
    case "update_character": {
      const updated = context.collections.updateInfluencer(
        user.id,
        String(args["id"] ?? ""),
        {
          ...(typeof args["name"] === "string" ? { name: args["name"] } : {}),
          ...(typeof args["description"] === "string" ? { description: args["description"] } : {}),
          ...(typeof args["image"] === "string" ? { image: args["image"] } : {}),
        },
      );
      if (!updated) throw new Error("Unknown character.");
      return { influencer: updated };
    }
    case "delete_character": {
      const removed = context.collections.deleteInfluencer(user.id, String(args["id"] ?? ""));
      if (!removed) throw new Error("Unknown character.");
      return { ok: true };
    }
    // ── Templates ────────────────────────────────────────────────────
    case "list_templates":
      return { templates: context.templates.list() };
    case "claim_template": {
      const template = context.templates.find(String(args["templateId"] ?? ""));
      if (!template) throw new Error("No such template. Call list_templates first.");
      try {
        const influencer = context.collections.createInfluencer(user.id, {
          handle: template.handle,
          name: template.label,
          description: `Ready-made look: ${template.label}.`,
          image: template.src,
        });
        return { influencer };
      } catch (cause) {
        throw new Error(cause instanceof Error ? cause.message : "Could not claim.");
      }
    }
    // ── Canvases ─────────────────────────────────────────────────────
    case "list_canvases":
      return { canvases: context.canvases.list(user.id) };
    case "get_canvas": {
      const canvas = context.canvases.find(String(args["canvasId"] ?? ""), user.id);
      if (!canvas) throw new Error("Unknown canvas.");
      const images = imageByHandle(context.collections.listInfluencers(user.id));
      return {
        canvas: {
          ...canvas,
          nodes: canvas.nodes.map((node) => ({
            ...node,
            data: { ...node.data, resolvedReferences: orderedNodeReferences(canvas, node, images) },
          })),
        },
      };
    }
    case "create_canvas": {
      const canvas = context.canvases.create(
        user.id,
        typeof args["name"] === "string" ? args["name"] : "",
      );
      return { canvas };
    }
    case "update_canvas": {
      const patch: { name?: string; nodes?: never } = {};
      if (typeof args["name"] === "string") patch.name = args["name"];
      if (Array.isArray(args["nodes"])) {
        (patch as { nodes?: unknown }).nodes = args["nodes"];
      }
      const canvas = context.canvases.update(
        String(args["canvasId"] ?? ""),
        user.id,
        patch as never,
      );
      if (!canvas) throw new Error("Unknown canvas.");
      return { canvas };
    }
    case "run_canvas_node": {
      const canvas = context.canvases.find(String(args["canvasId"] ?? ""), user.id);
      if (!canvas) throw new Error("Unknown canvas.");
      const node = canvas.nodes.find((entry) => entry.id === args["nodeId"]);
      if (!node) throw new Error("Unknown node. Call get_canvas first.");
      if (!node.data.model) throw new Error("This node has no model set.");
      const references = orderedNodeReferences(
        canvas,
        node,
        imageByHandle(context.collections.listInfluencers(user.id)),
      );
      const result = await submitGeneration(context, user, {
        modelKey: node.data.model,
        prompt: node.data.prompt,
        images: references.length > 0 ? references : undefined,
        aspectRatio: node.data.aspect,
        resolution: node.data.quality,
        duration: node.data.duration,
      });
      return { ...result, references };
    }
    case "get_canvas_node": {
      const canvas = context.canvases.find(String(args["canvasId"] ?? ""), user.id);
      if (!canvas) throw new Error("Unknown canvas.");
      const node = canvas.nodes.find((entry) => entry.id === args["nodeId"]);
      if (!node) throw new Error("Unknown node.");
      if (!node.data.jobId) return { node };
      const job = context.jobs.getForUser(node.data.jobId, user.id);
      if (!job) return { node };
      await pollJob(context, job.id);
      const current = context.jobs.get(job.id)!;
      return {
        node: {
          ...node,
          data: {
            ...node.data,
            status: current.state,
            error: current.error,
            output: current.assets[0]?.url ?? node.data.output,
            outputKind: current.assets[0]?.isVideo ? "video" : "image",
          },
        },
        job: { jobId: current.id, status: current.state, output: current.assets },
      };
    }
    // ── Workflows ────────────────────────────────────────────────────
    case "list_workflows":
      return { workflows: context.collections.listWorkflows(user.id) };
    case "create_workflow": {
      const model = findModel(String(args["modelKey"] ?? ""));
      if (!model) throw new Error(`Unknown model "${String(args["modelKey"] ?? "")}".`);
      const workflow = context.collections.createWorkflow(user.id, {
        name: typeof args["name"] === "string" ? args["name"] : "",
        modelKey: model.key,
        prompt: String(args["prompt"] ?? ""),
        settings: {},
      });
      return { workflow };
    }
    case "run_workflow": {
      const workflow = context.collections
        .listWorkflows(user.id)
        .find((entry) => entry.id === args["workflowId"]);
      if (!workflow) throw new Error("Unknown workflow.");
      return submitGeneration(context, user, {
        modelKey: workflow.modelKey,
        prompt: workflow.prompt,
      });
    }
    case "delete_workflow": {
      const removed = context.collections.deleteWorkflow(user.id, String(args["workflowId"] ?? ""));
      if (!removed) throw new Error("Unknown workflow.");
      return { ok: true };
    }
    // ── Agent ────────────────────────────────────────────────────────
    case "agent_plan": {
      const input = String(args["input"] ?? "").trim();
      if (!input) throw new Error("input is required.");
      let chatId = typeof args["chatId"] === "string" ? args["chatId"] : null;
      if (!chatId || !context.agent.getChat(user.id, chatId)) {
        chatId = context.agent.createChat(user.id, input.slice(0, 60)).id;
      }
      const characters = context.collections
        .listInfluencers(user.id)
        .map((entry) => ({ handle: entry.handle, name: entry.name }));
      const memories = context.agent
        .listMemories(user.id)
        .map((entry) => ({ key: entry.key, value: entry.value }));
      let plan = null as ReturnType<typeof fallbackPlan> | null;
      try {
        plan = await planWithLlm(
          {
            openaiKey: context.config.OPENAI_API_KEY,
            anthropicKey: context.config.ANTHROPIC_API_KEY,
            model: context.config.AGENT_MODEL,
          },
          { input, memories, characters },
        );
      } catch {
        plan = null;
      }
      if (!plan || !findModel(plan.model)) {
        plan = fallbackPlan(
          input,
          characters.map((c) => c.handle),
        );
      }
      const job = context.agent.createJob({
        id: `job_${Math.random().toString(16).slice(2, 12)}`,
        chatId,
        ownerId: user.id,
        status: args["autoRun"] === true ? "running" : "awaiting_approval",
        input,
        llmModel: context.config.AGENT_MODEL ?? null,
        plan,
        outputs: [],
        providerJobId: null,
        steps: plan.steps.map((step, index) => ({
          ...step,
          status: index === 0 ? "done" : "pending",
        })),
        error: null,
        createdAt: Date.now(),
        updatedAt: Date.now(),
      });
      if (args["autoRun"] === true) {
        const approved = await runAgentPlan(context, user, job.id, {});
        return { job: approved, costCredits: planCost(plan), chatId };
      }
      return { job, costCredits: planCost(plan), chatId };
    }
    case "agent_job_status": {
      const job = context.agent.getJob(user.id, String(args["jobId"] ?? ""));
      if (!job) throw new Error("Unknown agent job.");
      await syncAgentJob(context, job);
      return { job: context.agent.getJob(user.id, job.id) };
    }
    case "agent_approve": {
      const updated = await runAgentPlan(context, user, String(args["jobId"] ?? ""), {
        model: typeof args["model"] === "string" ? args["model"] : undefined,
        prompt: typeof args["prompt"] === "string" ? args["prompt"] : undefined,
        duration:
          args["duration"] !== undefined && args["duration"] !== null
            ? String(args["duration"])
            : undefined,
      });
      return { job: updated };
    }
    case "list_agent_chats":
      return { chats: context.agent.listChats(user.id) };
    case "list_agent_skills": {
      const { AGENT_SKILLS } = await import("../agent/store.js");
      return { skills: AGENT_SKILLS };
    }
    case "list_memories":
      return { memories: context.agent.listMemories(user.id) };
    case "save_memory": {
      const key = String(args["key"] ?? "");
      const value = String(args["value"] ?? "");
      if (!key.trim() || !value.trim()) throw new Error("key and value are required.");
      return { memory: context.agent.saveMemory(user.id, { key, value }) };
    }
    case "list_schedules":
      return { schedules: context.agent.listSchedules(user.id) };
    default:
      throw new Error(`Unknown tool "${name}". Call tools/list to see the catalogue.`);
  }
};

/** Read one resource URI for the caller. */
export const readResource = async (
  context: AppContext,
  user: User,
  uri: string,
): Promise<unknown> => {
  switch (uri) {
    case "modeldeck://models/catalog":
      return { models: modelsWithPrices(context) };
    case "modeldeck://credits/balance":
      return {
        balanceMillicredits: user.balanceMillicredits,
        balanceCredits: user.balanceMillicredits / 1000,
      };
    case "modeldeck://library/assets": {
      const assets = context.jobs
        .listForUser(user.id)
        .filter((job) => job.state === "completed")
        .flatMap((job) =>
          job.assets.map((asset) => ({
            url: asset.url,
            contentType: asset.contentType,
            isVideo: asset.isVideo,
            modelKey: job.modelKey,
            prompt: job.prompt,
            jobId: job.id,
          })),
        );
      return { assets };
    }
    case "modeldeck://characters/list":
      return { influencers: context.collections.listInfluencers(user.id) };
    case "modeldeck://canvases/list":
      return { canvases: context.canvases.list(user.id) };
    case "modeldeck://agent/skills": {
      const { AGENT_SKILLS } = await import("../agent/store.js");
      return { skills: AGENT_SKILLS };
    }
    default:
      throw new Error(`Unknown resource "${uri}".`);
  }
};

/** Render one prompt with the caller's arguments. */
export const getPrompt = async (
  context: AppContext,
  user: User,
  name: string,
  args: Record<string, unknown>,
): Promise<{ messages: Array<{ role: string; content: { type: string; text: string } }> }> => {
  const characters = context.collections
    .listInfluencers(user.id)
    .map((entry) => `@${entry.handle}`)
    .join(", ");
  const brief = String(args["brief"] ?? "[describe the shot]");
  const wrap = (text: string) => [{ role: "user", content: { type: "text", text } }];
  switch (name) {
    case "image_shoot":
      return {
        messages: wrap(
          `Render a still: ${brief}. Steps: 1) call list_models (task text-to-image) and pick a model; ` +
            `2) call estimate_cost; 3) call generate_image${characters ? `; known cast: ${characters}` : ""}; ` +
            `4) poll job_status until completed. Character ${String(args["character"] ?? "—")} uses their anchor image as the reference.`,
        ),
      };
    case "video_shot":
      return {
        messages: wrap(
          `Render a ${String(args["duration"] ?? "5")}s clip: ${brief}. Steps: 1) list_models (task text-to-video / image-to-video); ` +
            `2) estimate_cost; 3) generate_video; 4) poll job_status until completed.`,
        ),
      };
    case "character_scene":
      return {
        messages: wrap(
          `Character-consistent scene: ${brief}. Steps: 1) list_characters and pick the face; ` +
            `2) generate_image with that character's image in images[]; 3) poll job_status. ` +
            `Known cast: ${characters || "none yet — create_character first"}.`,
        ),
      };
    case "canvas_chain":
      return {
        messages: wrap(
          `Multi-step chain: ${brief}. Steps: 1) create_canvas; 2) update_canvas with the node chain ` +
            `(character node → scene node → video node, wired via sourceNodeIds); ` +
            `3) run_canvas_node per node in order, polling get_canvas_node between steps.`,
        ),
      };
    default:
      throw new Error(`Unknown prompt "${name}".`);
  }
};

// ── Internal helpers ──────────────────────────────────────────────────

const buildKit = async (
  context: AppContext,
  influencerId: string,
  userId: string,
  anchorUrl: string,
  kitModelKey?: string,
): Promise<void> => {
  const legs: Array<{ modelKey: string; role: string; prompt: string }> =
    kitModelKey
      ? [
          {
            modelKey: kitModelKey,
            role: "turnaround",
            prompt: `Keep the exact same person from the reference image: identical face. six-view character turnaround of the same person, consistent face, front / 3/4 left / 3/4 right / profile left / profile right / back, neutral lighting, white background, full body, photorealistic`,
          },
          {
            modelKey: kitModelKey,
            role: "full-body",
            prompt: `Keep the exact same person from the reference image: identical face. full body portrait of the same person, consistent face, neutral lighting, studio background, photorealistic`,
          },
          { modelKey: "bagel", role: "spec", prompt: "" },
        ]
      : [
          { modelKey: "flux-2-multiple-angles", role: "turnaround", prompt: "" },
          { modelKey: "flux-2-full-portrait", role: "full-body", prompt: "" },
          { modelKey: "bagel", role: "spec", prompt: "" },
        ];
  for (const leg of legs) {
    const model = findModel(leg.modelKey);
    if (!model) continue;
    const provider = context.providerFor(model.provider);
    if (!provider?.configured) continue;
    try {
      const submitted = await provider.submit(model, { images: [anchorUrl], prompt: leg.prompt });
      const current = context.collections
        .listInfluencers(userId)
        .find((entry) => entry.id === influencerId);
      context.collections.updateInfluencer(userId, influencerId, {
        kitJobs: [...(current?.kitJobs ?? []), { modelKey: leg.modelKey, providerJobId: submitted.providerJobId, role: leg.role }],
      });
    } catch {
      // A failed kit leg never blocks the character itself.
    }
  }
};

const syncAgentJob = async (
  context: AppContext,
  job: { id: string; status: string; providerJobId: string | null; ownerId: string; plan?: unknown },
): Promise<void> => {
  if (job.status !== "running" || !job.providerJobId) return;
  const providerJob = context.jobs.getForUser(job.providerJobId, job.ownerId);
  if (!providerJob) return;
  if (providerJob.state === "completed") {
    context.agent.updateJob(job.id, {
      status: "completed",
      outputs: providerJob.assets.map((asset) => ({
        url: asset.url,
        kind: asset.isVideo ? ("video" as const) : ("image" as const),
      })),
    });
  } else if (providerJob.state === "failed") {
    context.agent.updateJob(job.id, {
      status: "failed",
      error: providerJob.error ?? "The run failed.",
    });
  }
};

const runAgentPlan = async (
  context: AppContext,
  user: User,
  jobId: string,
  override: { model?: string; prompt?: string; duration?: string },
) => {
  const job = context.agent.getJob(user.id, jobId);
  if (!job) throw new Error("Unknown agent job.");
  const base = job.plan ?? fallbackPlan(job.input);
  const plan = {
    ...base,
    ...(override.model ? { model: override.model } : {}),
    ...(override.prompt ? { prompt: override.prompt } : {}),
    ...(override.duration !== undefined ? { duration: override.duration } : {}),
  };
  const model = findModel(plan.model);
  if (!model) throw new Error(`Unknown model "${plan.model}".`);
  if (!model.available) throw new Error(model.unavailableReason ?? "Model unavailable.");
  const provider = context.providerFor(model.provider);
  if (!provider?.configured) throw new Error(`No ${model.provider} provider key on this host.`);
  const credits = Math.round(planCost(plan) * 1000);
  if ((context.users.findById(user.id)?.balanceMillicredits ?? 0) < credits) {
    throw new Error("Not enough credits for this plan.");
  }
  try {
    const submitted = await provider.submit(model, {
      prompt: plan.prompt,
      duration: plan.duration ?? undefined,
    });
    const providerJob = context.jobs.create({
      userId: user.id,
      modelKey: model.key,
      provider: model.provider,
      providerJobId: submitted.providerJobId,
      prompt: plan.prompt,
      referenceImages: [],
      costMillicredits: credits,
    });
    context.users.addBalance(user.id, -credits);
    const updated = context.agent.updateJob(job.id, {
      plan,
      status: "running",
      error: null,
      outputs: [],
      providerJobId: providerJob.id,
    });
    return updated ?? job;
  } catch (cause) {
    const message =
      cause instanceof ProviderError || cause instanceof Error
        ? cause.message
        : "The run failed.";
    throw new Error(message);
  }
};
