/**
 * Canvases.
 *
 * A canvas is a saved node graph. Each node is one generation step: what to
 * make, with which model, and — when it has run — what came out. A node can
 * take its reference images from another node's output, which is how a
 * canvas chains a character into a scene.
 *
 * The shape follows a workflow where a canvas is a workflow
 * whose `nodes` each carry a `data` object with a `kind` and an `output`.
 */

import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

export type CanvasNodeKind = "image" | "video" | "text";
export type CanvasNodeStatus =
  | "idle"
  | "queued"
  | "running"
  | "completed"
  | "failed";

export interface CanvasNodeData {
  /** Model key from the registry. */
  model?: string;
  prompt?: string;
  aspect?: string;
  quality?: string;
  duration?: string;
  /** Media URL produced by the last run. */
  output?: string;
  outputKind?: "image" | "video";
  /** Nodes whose output feeds this one. */
  sourceNodeIds?: string[];
  /** Job id of the last run, for polling. */
  jobId?: string;
  status?: CanvasNodeStatus;
  error?: string | null;
}

export interface CanvasNode {
  id: string;
  kind: CanvasNodeKind;
  /** Position on the canvas surface, in pixels. */
  x: number;
  y: number;
  data: CanvasNodeData;
}

export interface Canvas {
  id: string;
  ownerId: string;
  name: string;
  nodes: CanvasNode[];
  /**
   * Set for seeded preset canvases (see canvas-presets.ts). Seeding matches
   * on this so user edits to a preset are never overwritten; per-user
   * tombstones mean a deleted preset stays deleted across restarts.
   */
  seedKey?: string;
  createdAt: number;
  updatedAt: number;
}

interface CanvasFile {
  version: 1;
  canvases: Canvas[];
  /** seedKey tombstones per user: once seeded, never re-seed (deletes stick). */
  seeded?: Record<string, string[]>;
}

const MAX_NODES = 200;

export class CanvasStore {
  private readonly path: string;
  private file: CanvasFile;

  constructor(path: string) {
    this.path = path;
    try {
      this.file = JSON.parse(readFileSync(path, "utf8")) as CanvasFile;
    } catch {
      this.file = { version: 1, canvases: [] };
    }
    if (!Array.isArray(this.file.canvases)) this.file.canvases = [];
    if (!this.file.seeded || typeof this.file.seeded !== "object") {
      this.file.seeded = {};
    }
  }

  private persist(): void {
    mkdirSync(dirname(this.path), { recursive: true });
    writeFileSync(this.path, JSON.stringify(this.file, null, 1), "utf8");
  }

  list(ownerId: string): Canvas[] {
    return this.file.canvases
      .filter((canvas) => canvas.ownerId === ownerId)
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }

  find(id: string, ownerId: string): Canvas | undefined {
    return this.file.canvases.find(
      (canvas) => canvas.id === id && canvas.ownerId === ownerId,
    );
  }

  create(ownerId: string, name: string): Canvas {
    const now = Date.now();
    const canvas: Canvas = {
      id: `cvs_${randomBytes(10).toString("hex")}`,
      ownerId,
      name: name.trim() || "Untitled canvas",
      nodes: [],
      createdAt: now,
      updatedAt: now,
    };
    this.file.canvases.push(canvas);
    this.persist();
    return canvas;
  }

  /**
   * Insert a preset canvas for a user, once. Returns the existing canvas
   * when already seeded; returns undefined when the preset was seeded
   * before and the user has since deleted it (deletions stick).
   */
  seedDefault(
    ownerId: string,
    preset: { seedKey: string; name: string; nodes: CanvasNode[] },
  ): Canvas | undefined {
    const existing = this.file.canvases.find(
      (canvas) => canvas.ownerId === ownerId && canvas.seedKey === preset.seedKey,
    );
    if (existing) {
      // One-time migrations for preset canvases seeded by older builds.
      // Both are pattern-scoped so hand-edited prompts/models survive:
      // 1) Nano Banana 2 → 3 model pair swap.
      // 2) Verbose identity re-descriptions → short lock-line + dress +
      //    scene (references now anchor the face; see canvas-presets).
      let migrated = false;
      const LEGACY_LOCK_PREFIX =
        "Keep the exact same woman from the reference image: identical face and bone structure,";
      for (const node of existing.nodes) {
        if (node.data.model === "hiapi-nano-2") {
          node.data.model = "hiapi-nano-3";
          migrated = true;
        } else if (node.data.model === "hiapi-nano-2-edit") {
          node.data.model = "hiapi-nano-3-edit";
          migrated = true;
        }
        if (
          typeof node.data.prompt === "string" &&
          node.data.prompt.startsWith(LEGACY_LOCK_PREFIX)
        ) {
          const presetNode = preset.nodes.find((p) => p.id === node.id);
          if (presetNode) {
            node.data.prompt = presetNode.data.prompt;
            migrated = true;
          }
        }
      }
      if (migrated) {
        existing.updatedAt = Date.now();
        this.persist();
      }
      return existing;
    }
    const done = (this.file.seeded ??= {})[ownerId] ??= [];
    if (done.includes(preset.seedKey)) return undefined;
    const now = Date.now();
    const canvas: Canvas = {
      id: `cvs_${randomBytes(10).toString("hex")}`,
      ownerId,
      name: preset.name,
      nodes: JSON.parse(JSON.stringify(preset.nodes)) as CanvasNode[],
      seedKey: preset.seedKey,
      createdAt: now,
      updatedAt: now,
    };
    this.file.canvases.push(canvas);
    done.push(preset.seedKey);
    this.persist();
    return canvas;
  }

  update(
    id: string,
    ownerId: string,
    patch: Partial<Pick<Canvas, "name" | "nodes">>,
    opts: { runtime?: boolean } = {},
  ): Canvas | undefined {
    const canvas = this.find(id, ownerId);
    if (!canvas) return undefined;
    if (patch.name !== undefined) canvas.name = patch.name.trim() || canvas.name;
    if (patch.nodes !== undefined) {
      if (patch.nodes.length > MAX_NODES) {
        throw new Error(`A canvas holds at most ${MAX_NODES} nodes.`);
      }
      if (opts.runtime) {
        // Internal writers (run, poll): full write, results included.
        canvas.nodes = patch.nodes;
      } else {
        // External saves (autosave from the editor) carry configuration
        // only — model, prompt, wires, positions. Run state (jobId, status,
        // output, error) is owned by the server: a stale tab autosaving an
        // old snapshot must never wipe a finished result or a live job id.
        const stored = new Map(canvas.nodes.map((entry) => [entry.id, entry]));
        canvas.nodes = patch.nodes.map((incoming) => {
          const {
            jobId,
            status,
            output,
            outputKind,
            error,
            resolvedReferences,
            ...config
          } = incoming.data as CanvasNodeData & {
            resolvedReferences?: string[];
          };
          void jobId;
          void status;
          void output;
          void outputKind;
          void error;
          void resolvedReferences;
          const current = stored.get(incoming.id);
          if (!current) return { ...incoming, data: { ...config } };
          if ((config.model ?? null) !== (current.data.model ?? null)) {
            // New model: the old result no longer applies.
            return {
              ...incoming,
              data: { ...config, status: "idle" as const, error: null },
            };
          }
          return {
            ...incoming,
            data: {
              ...config,
              jobId: current.data.jobId,
              status: current.data.status,
              output: current.data.output,
              outputKind: current.data.outputKind,
              error: current.data.error,
            },
          };
        });
      }
    }
    canvas.updatedAt = Date.now();
    this.persist();
    return canvas;
  }

  remove(id: string, ownerId: string): boolean {
    const index = this.file.canvases.findIndex(
      (canvas) => canvas.id === id && canvas.ownerId === ownerId,
    );
    if (index < 0) return false;
    this.file.canvases.splice(index, 1);
    this.persist();
    return true;
  }
}

/**
 * The reference images a node should send: the outputs of the nodes it is
 * wired to, in the order those nodes are wired.
 */
export const resolveNodeReferences = (
  canvas: Canvas,
  node: CanvasNode,
): string[] => {
  const byId = new Map(canvas.nodes.map((entry) => [entry.id, entry]));
  const urls: string[] = [];
  for (const sourceId of node.data.sourceNodeIds ?? []) {
    const source = byId.get(sourceId);
    const output = source?.data.output;
    if (typeof output === "string" && output.length > 0 && !urls.includes(output)) {
      urls.push(output);
    }
  }
  return urls;
};

/** `@handle` mentions in a piece of prompt text, lower-cased, in order. */
export const mentionHandlesIn = (text: string | undefined): string[] =>
  [...(text ?? "").matchAll(/@([A-Za-z0-9_]{1,40})/g)].map((match) =>
    match[1]!.toLowerCase(),
  );

/** handle (lowercase) → portrait image, first influencer per handle wins. */
export const imageByHandle = (
  influencers: Array<{ handle: string; image?: unknown }>,
): Map<string, string> => {
  const map = new Map<string, string>();
  for (const influencer of influencers) {
    const handle = influencer.handle.toLowerCase();
    if (
      typeof influencer.image === "string" &&
      influencer.image.length > 0 &&
      !map.has(handle)
    ) {
      map.set(handle, influencer.image);
    }
  }
  return map;
};

/**
 * The reference images a run actually sends, in priority order:
 *
 * 1. `@mentioned` characters — the node's own prompt first, then every
 *    ancestor's prompt (breadth-first), so a character named on the main
 *    node anchors the whole flow, scene after scene. The original portrait
 *    is ground truth: re-anchoring to it every time prevents the drift
 *    that chaining generated outputs would compound.
 * 2. Wired upstream outputs (the base portrait carries dress/style).
 *
 * Duplicates are dropped, order preserved.
 */
export const orderedNodeReferences = (
  canvas: Canvas,
  node: CanvasNode,
  imagesByHandle: ReadonlyMap<string, string>,
): string[] => {
  const refs: string[] = [];
  const push = (url: string | undefined): void => {
    if (url && url.length > 0 && !refs.includes(url)) refs.push(url);
  };
  const seenHandles = new Set<string>();
  const collect = (text: string | undefined): void => {
    for (const handle of mentionHandlesIn(text)) {
      if (seenHandles.has(handle)) continue;
      seenHandles.add(handle);
      push(imagesByHandle.get(handle));
    }
  };
  collect(node.data.prompt);
  const byId = new Map(canvas.nodes.map((entry) => [entry.id, entry]));
  const visited = new Set<string>([node.id]);
  const queue = [...(node.data.sourceNodeIds ?? [])];
  while (queue.length > 0) {
    const id = queue.shift()!;
    if (visited.has(id)) continue;
    visited.add(id);
    const ancestor = byId.get(id);
    if (!ancestor) continue;
    collect(ancestor.data.prompt);
    queue.push(...(ancestor.data.sourceNodeIds ?? []));
  }
  for (const url of resolveNodeReferences(canvas, node)) push(url);
  return refs;
};
