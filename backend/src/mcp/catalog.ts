/**
 * ModelDeck MCP catalogue — the single source of truth for the MCP surface.
 *
 * FastMCP-style: every tool, resource and prompt the server speaks is declared
 * here, and both transports (Streamable HTTP in `routes/mcp.ts` and stdio in
 * `mcp/stdio.ts`) serve exactly this surface. Add a feature once here and it
 * appears everywhere, including the studio's MCP page.
 *
 * Tool names are snake_case and stable — MCP clients cache them.
 */

export interface McpToolDef {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface McpResourceDef {
  uri: string;
  name: string;
  description: string;
  mimeType: string;
}

export interface McpPromptDef {
  name: string;
  description: string;
  arguments: Array<{ name: string; description: string; required?: boolean }>;
}

const obj = (
  properties: Record<string, unknown>,
  required: string[] = [],
): Record<string, unknown> => ({
  type: "object",
  properties,
  required,
  additionalProperties: false,
});

const str = (description: string): Record<string, unknown> => ({
  type: "string",
  description,
});

const optStr = (description: string): Record<string, unknown> => ({
  type: "string",
  description,
});

const strArr = (description: string): Record<string, unknown> => ({
  type: "array",
  items: { type: "string" },
  description,
});

const GENERATE_PROPS: Record<string, unknown> = {
  modelKey: {
    type: "string",
    description: "Model key from list_models, e.g. flux-2-max, kling-3.0, sora-2.",
  },
  prompt: str("Text prompt. Required unless the model takes only a reference image."),
  images: strArr("Reference image URLs (character consistency, edits, image-to-video). Max 8."),
  aspectRatio: optStr('Aspect ratio, e.g. "16:9", "9:16", "1:1".'),
  resolution: optStr('Output tier/quality, e.g. "1K", "2K" for images, "720p"/"1080p" for video.'),
  duration: optStr("Video duration in seconds, e.g. \"5\", \"8\", \"10\"."),
  seed: { type: "integer", description: "Deterministic seed for reproducible runs." },
};

export const MCP_SERVER_NAME = "modeldeck";
export const MCP_SERVER_VERSION = "0.2.0";
export const MCP_PROTOCOL_VERSION = "2025-06-18";

export const TOOLS: McpToolDef[] = [
  // ── Catalogue & pricing ──────────────────────────────────────────────
  {
    name: "list_models",
    description:
      "List every image, video, upscale and understanding model with its task, accepted inputs and cost. Call this first to pick a modelKey.",
    inputSchema: obj({
      task: {
        type: "string",
        description:
          "Filter by task: text-to-image, image-to-image, text-to-video, image-to-video, video-to-video, upscale-image, upscale-video, image-to-text.",
      },
      search: str("Free-text filter on name or key, e.g. \"kling\", \"upscale\"."),
    }),
  },
  {
    name: "get_model",
    description: "Full detail for one model: inputs, prices per tier, durations, availability.",
    inputSchema: obj({ modelKey: str("Model key from list_models.") }, ["modelKey"]),
  },
  {
    name: "estimate_cost",
    description: "Price a run in provider USD and credits before spending anything.",
    inputSchema: obj(
      {
        modelKey: str("Model key from list_models."),
        resolution: optStr('Image tier ("1K"/"2K"/"4K") or video quality ("720p"/"1080p").'),
        duration: optStr("Video seconds, e.g. \"5\"."),
        images: strArr("Reference images, when the run edits or animates one."),
      },
      ["modelKey"],
    ),
  },
  // ── Generation ───────────────────────────────────────────────────────
  {
    name: "generate",
    description:
      "Start any generation. Returns a job id immediately; poll job_status for the result. Covers image, video, edit and upscale models.",
    inputSchema: obj(GENERATE_PROPS, ["modelKey"]),
  },
  {
    name: "generate_image",
    description: "Start a still generation (text-to-image or image edit). Returns a job id; poll job_status.",
    inputSchema: obj(GENERATE_PROPS, ["modelKey"]),
  },
  {
    name: "generate_video",
    description: "Start a clip generation (text-to-video, image-to-video, video edit). Returns a job id; poll job_status.",
    inputSchema: obj(GENERATE_PROPS, ["modelKey"]),
  },
  {
    name: "upscale",
    description: "Upscale a still or clip. Picks a Topaz/SeedVR model automatically unless modelKey is given.",
    inputSchema: obj({
      modelKey: optStr("Upscale model key, e.g. topaz-image-upscale. Auto-picked when omitted."),
      imageUrl: optStr("Image URL to upscale."),
      videoUrl: optStr("Video URL to upscale."),
    }),
  },
  {
    name: "job_status",
    description: "Poll a generation job: queued/running/completed/failed plus output URLs when done.",
    inputSchema: obj({ jobId: str("Job id returned by generate.") }, ["jobId"]),
  },
  {
    name: "list_jobs",
    description: "Recent generation jobs for the caller, newest first.",
    inputSchema: obj({ limit: { type: "integer", description: "Max jobs to return (default 20, max 100)." } }),
  },
  {
    name: "library",
    description: "Finished outputs (completed job assets) — the caller's media library.",
    inputSchema: obj({ limit: { type: "integer", description: "Max assets to return (default 50, max 200)." } }),
  },
  {
    name: "credit_balance",
    description: "Remaining credit balance for the caller.",
    inputSchema: obj({}),
  },
  // ── Characters ───────────────────────────────────────────────────────
  {
    name: "list_characters",
    description: "Saved characters (influencers) with identity kits. Use one's image as a reference for a consistent face.",
    inputSchema: obj({}),
  },
  {
    name: "list_avatars",
    description: "Alias of list_characters (kept for older clients). Lists the caller's saved characters.",
    inputSchema: obj({}),
  },
  {
    name: "get_character",
    description: "One character by id or @handle, with kit status, references and spec.",
    inputSchema: obj({ idOrHandle: str("Character id (inf_…) or handle, with or without @.") }, ["idOrHandle"]),
  },
  {
    name: "create_character",
    description: "Save a new character from a face photo. Builds an identity kit (turnaround + full body + spec) automatically unless buildKit is false.",
    inputSchema: obj(
      {
        handle: str("Lowercase handle without @, e.g. \"nova\"."),
        name: optStr("Display name."),
        description: optStr("Short description."),
        image: str("Face anchor image URL."),
        buildKit: { type: "boolean", description: "Build the identity kit (default true)." },
        kitModel: optStr("Optional edit/character model key to build the kit images with (e.g. \"hiapi-nano-3-edit\"). Defaults to the Flux kit models."),
      },
      ["handle", "image"],
    ),
  },
  {
    name: "update_character",
    description: "Rename or re-describe a character.",
    inputSchema: obj(
      {
        id: str("Character id (inf_…)."),
        name: optStr("New display name."),
        description: optStr("New description."),
        image: optStr("New anchor image URL."),
      },
      ["id"],
    ),
  },
  {
    name: "delete_character",
    description: "Delete a character.",
    inputSchema: obj({ id: str("Character id (inf_…).") }, ["id"]),
  },
  // ── Templates ────────────────────────────────────────────────────────
  {
    name: "list_templates",
    description: "Ready-made looks: 44 curated starter characters that can be claimed into the caller's cast.",
    inputSchema: obj({}),
  },
  {
    name: "claim_template",
    description: "Claim a ready-made look into the caller's characters.",
    inputSchema: obj({ templateId: str("Template id from list_templates.") }, ["templateId"]),
  },
  // ── Canvases ─────────────────────────────────────────────────────────
  {
    name: "list_canvases",
    description: "Saved node-graph canvases (chained generation boards).",
    inputSchema: obj({}),
  },
  {
    name: "get_canvas",
    description: "One canvas with its nodes and each node's resolved reference images.",
    inputSchema: obj({ canvasId: str("Canvas id (cvs_…).") }, ["canvasId"]),
  },
  {
    name: "create_canvas",
    description: "Create an empty canvas (node graph) for chaining generations.",
    inputSchema: obj({ name: optStr("Canvas name.") }),
  },
  {
    name: "update_canvas",
    description: "Rename a canvas or save its nodes (wires + prompts + models).",
    inputSchema: obj({
      canvasId: str("Canvas id."),
      name: optStr("New name."),
      nodes: {
        type: "array",
        description: "Full node list to save. Get the shape from get_canvas first.",
        items: { type: "object" },
      },
    }),
  },
  {
    name: "run_canvas_node",
    description: "Run one canvas node: resolves its wired references and submits the generation. Returns a job id.",
    inputSchema: obj(
      {
        canvasId: str("Canvas id."),
        nodeId: str("Node id within the canvas."),
      },
      ["canvasId", "nodeId"],
    ),
  },
  {
    name: "get_canvas_node",
    description: "Read one canvas node's latest result (polls the provider once and folds it into the node).",
    inputSchema: obj(
      {
        canvasId: str("Canvas id."),
        nodeId: str("Node id within the canvas."),
      },
      ["canvasId", "nodeId"],
    ),
  },
  // ── Workflows ────────────────────────────────────────────────────────
  {
    name: "list_workflows",
    description: "Saved generation recipes (model + prompt + settings).",
    inputSchema: obj({}),
  },
  {
    name: "create_workflow",
    description: "Save a generation recipe for reuse.",
    inputSchema: obj(
      {
        name: optStr("Workflow name."),
        modelKey: str("Model key from list_models."),
        prompt: str("Prompt text."),
      },
      ["modelKey", "prompt"],
    ),
  },
  {
    name: "run_workflow",
    description: "Run a saved workflow as a generation. Returns a job id; poll job_status.",
    inputSchema: obj({ workflowId: str("Workflow id (wfl_…).") }, ["workflowId"]),
  },
  {
    name: "delete_workflow",
    description: "Delete a saved workflow.",
    inputSchema: obj({ workflowId: str("Workflow id (wfl_…).") }, ["workflowId"]),
  },
  // ── Agent ────────────────────────────────────────────────────────────
  {
    name: "agent_plan",
    description:
      "Plan-first generation: describe what you want, an LLM turns it into a model+prompt+duration plan. Approve with agent_approve before it runs (or pass autoRun true).",
    inputSchema: obj(
      {
        input: str("What to make, e.g. \"a lighthouse at dusk, 5s clip\". Mention @handle for a character."),
        chatId: optStr("Agent chat id. A new chat is created when omitted."),
        autoRun: { type: "boolean", description: "Run immediately without approval (default false)." },
      },
      ["input"],
    ),
  },
  {
    name: "agent_job_status",
    description: "Status of an agent plan/run job, with outputs when complete.",
    inputSchema: obj({ jobId: str("Agent job id (job_…).") }, ["jobId"]),
  },
  {
    name: "agent_approve",
    description: "Approve an awaiting plan (optionally overriding model/prompt/duration) and run it.",
    inputSchema: obj({
      jobId: str("Agent job id."),
      model: optStr("Override model key."),
      prompt: optStr("Override prompt."),
      duration: optStr("Override duration in seconds."),
    }),
  },
  {
    name: "list_agent_chats",
    description: "Agent chat sessions for the caller.",
    inputSchema: obj({}),
  },
  {
    name: "list_agent_skills",
    description: "What the agent can do (generate image/video, use character, upscale, canvas).",
    inputSchema: obj({}),
  },
  {
    name: "list_memories",
    description: "Facts the agent keeps and puts into every plan.",
    inputSchema: obj({}),
  },
  {
    name: "save_memory",
    description: "Save a fact the agent should remember for future plans.",
    inputSchema: obj(
      {
        key: str("Memory key, e.g. \"style\"."),
        value: str("Memory value, e.g. \"cinematic, teal shadows\"."),
      },
      ["key", "value"],
    ),
  },
  {
    name: "list_schedules",
    description: "Recurring agent jobs.",
    inputSchema: obj({}),
  },
];

export const RESOURCES: McpResourceDef[] = [
  {
    uri: "modeldeck://models/catalog",
    name: "Model catalogue",
    description: "Every model with task, inputs and cost. Same data as list_models.",
    mimeType: "application/json",
  },
  {
    uri: "modeldeck://credits/balance",
    name: "Credit balance",
    description: "The caller's remaining credit balance.",
    mimeType: "application/json",
  },
  {
    uri: "modeldeck://library/assets",
    name: "Media library",
    description: "Finished outputs (completed job assets).",
    mimeType: "application/json",
  },
  {
    uri: "modeldeck://characters/list",
    name: "Characters",
    description: "Saved characters with identity kits.",
    mimeType: "application/json",
  },
  {
    uri: "modeldeck://canvases/list",
    name: "Canvases",
    description: "Saved node-graph canvases.",
    mimeType: "application/json",
  },
  {
    uri: "modeldeck://agent/skills",
    name: "Agent skills",
    description: "What the agent can do.",
    mimeType: "application/json",
  },
];

export const PROMPTS: McpPromptDef[] = [
  {
    name: "image_shoot",
    description: "Guided still shoot: picks a model for the style and renders one image.",
    arguments: [
      { name: "brief", description: "What to shoot, e.g. \"portrait of @nova at golden hour\"", required: true },
      { name: "character", description: "Optional @handle for face consistency." },
    ],
  },
  {
    name: "video_shot",
    description: "Guided clip: picks a video model and renders a short clip.",
    arguments: [
      { name: "brief", description: "What happens in the clip.", required: true },
      { name: "duration", description: "Seconds, e.g. \"5\"." },
    ],
  },
  {
    name: "character_scene",
    description: "Character-consistent scene: lists the cast, then renders with the chosen face as reference.",
    arguments: [{ name: "brief", description: "Scene description.", required: true }],
  },
  {
    name: "canvas_chain",
    description: "Multi-step canvas run: character into scene into video.",
    arguments: [{ name: "brief", description: "End-to-end description of the chain.", required: true }],
  },
];
