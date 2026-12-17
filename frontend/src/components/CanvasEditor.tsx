import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  api,
  type Canvas,
  type CanvasNode,
  type Influencer,
  type ModelSummary,
} from "../lib/api";
import { firstPrice } from "../components/ModelPicker";
import { DownloadButton } from "../components/DownloadButton";
import {
  curveBetween,
  routedPath,
  type Pt,
  type Rect,
} from "../lib/wireRouting";
import { MentionInput, mentionedCharacters } from "../components/MentionInput";
import { toast } from "../components/Toast";

const NODE_WIDTH = 248;
const NODE_HEIGHT = 236;

/** How far the pointer must travel before a press becomes a drag. */
const DRAG_THRESHOLD_PX = 5;

type PortKind = "in" | "out";

interface PendingPort {
  nodeId: string;
  port: PortKind;
  startX: number;
  startY: number;
  dragging: boolean;
}

interface LinkGuide {
  fromId: string;
  port: PortKind;
  x: number;
  y: number;
  hoverId: string | null;
}

const newNode = (
  kind: CanvasNode["kind"],
  x: number,
  y: number,
): CanvasNode => ({
  id: `nd_${Math.random().toString(16).slice(2, 10)}`,
  kind,
  x,
  y,
  data: {
    model: kind === "video" ? "kling-3.0" : "flux-2-max",
    prompt: "",
    aspect: "1:1",
    quality: kind === "video" ? "720p" : "1K",
    sourceNodeIds: [],
    status: "idle",
    error: null,
  },
});

/**
 * The canvas editor.
 *
 * A canvas is a graph of generation nodes. Each node holds a model, a prompt
 * and the settings for one run; wiring a node's output into another node's
 * input makes the second one use the first one's result as its reference
 * image. That is the whole idea: chain a character into a scene, then a
 * scene into a video.
 *
 * Linking is decided by movement, not by which handler runs:
 *
 *   - press a dot and move  → a drag, and the drop decides the wire
 *   - press a dot and release without moving → a click
 *
 * A click on an output dot picks that node as the source; a click on an input
 * dot then attaches the picked source to it. A click on an input dot with
 * nothing picked opens a list of the other nodes to link from, so linking
 * never depends on hitting a small dot.
 */
export const CanvasEditor = ({ canvasId }: { canvasId: string }) => {
  const [canvas, setCanvas] = useState<Canvas | null>(null);
  const [models, setModels] = useState<ModelSummary[]>([]);
  const [characters, setCharacters] = useState<Influencer[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [videoAspect, setVideoAspect] = useState<Record<string, number>>({});
  /** The clicked wire (source → target), deletable via Delete key/button. */
  const [selectedWire, setSelectedWire] = useState<{
    from: string;
    to: string;
  } | null>(null);
  /** True while Run-all is walking the flow node by node. */
  const [runningAll, setRunningAll] = useState(false);
  const [pickSourceFor, setPickSourceFor] = useState<string | null>(null);
  /** True while the canvas name is being edited. */
  const [renaming, setRenaming] = useState(false);
  const [draftName, setDraftName] = useState("");
  const nameInput = useRef<HTMLInputElement | null>(null);
  const [guide, setGuide] = useState<LinkGuide | null>(null);
  const [error, setError] = useState<string | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  /**
   * Canvas zoom (0.25–2). Applied as CSS `zoom` on the inner surface only,
   * so the surrounding site keeps its size; all pointer math converts
   * through `toLayout` so dragging/connecting stay exact at any zoom.
   */
  const [zoom, setZoom] = useState<number>(() => {
    try {
      const v = Number(window.localStorage.getItem("modeldeck:canvas-zoom"));
      return v >= 0.25 && v <= 2 ? v : 1;
    } catch {
      return 1;
    }
  });
  const zoomRef = useRef(zoom);
  const surfaceRef = useRef<HTMLDivElement | null>(null);
  const zoomAnchor = useRef<{ before: Pt; x: number; y: number } | null>(null);

  useEffect(() => {
    zoomRef.current = zoom;
    try {
      window.localStorage.setItem("modeldeck:canvas-zoom", String(zoom));
    } catch {
      /* storage unavailable */
    }
  }, [zoom]);

  /** Client point → canvas layout coordinates (undoes zoom + scroll). */
  const toLayout = useCallback((clientX: number, clientY: number): Pt => {
    const rect = innerRef.current?.getBoundingClientRect();
    if (!rect) return { x: clientX, y: clientY };
    const z = zoomRef.current;
    return { x: (clientX - rect.left) / z, y: (clientY - rect.top) / z };
  }, []);

  /** Zoom, keeping the layout point under the anchor (cursor or centre)
   *  stationary on screen. */
  const zoomTo = useCallback(
    (next: number, clientX?: number, clientY?: number) => {
      const clamped = Math.min(2, Math.max(0.25, next));
      const surface = surfaceRef.current;
      if (surface) {
        const rect = surface.getBoundingClientRect();
        const ax = clientX ?? rect.left + rect.width / 2;
        const ay = clientY ?? rect.top + rect.height / 2;
        zoomAnchor.current = { before: toLayout(ax, ay), x: ax, y: ay };
      }
      setZoom(clamped);
    },
    [toLayout],
  );
  /**
   * Measured port centres in canvas-inner coordinates ("id:in" / "id:out").
   * Wires must start/end on the actual dots: node heights vary with content
   * (preview, download row, errors), so the old fixed-height formula drew
   * threads through empty air above/below the ports.
   */
  const [ports, setPorts] = useState<Map<string, Pt>>(new Map());
  /** Measured node rectangles — obstacles wires must route around. */
  const [nodeRects, setNodeRects] = useState<Map<string, Rect>>(new Map());
  const portsKey = useRef("");

  const saveTimer = useRef<number | null>(null);
  const dragging = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const pending = useRef<PendingPort | null>(null);
  /**
   * The picked source, held in a ref as well as in state.
   *
   * The pointer listeners are created when a port is pressed, so they close
   * over whatever `armed` was at that moment. A click on an output dot sets
   * the source afterwards, so the listener has to read the current value, not
   * the one it captured.
   */
  const armedRef = useRef<string | null>(null);
  const [armed, setArmedState] = useState<string | null>(null);
  const setArmed = useCallback((value: string | null) => {
    armedRef.current = value;
    setArmedState(value);
  }, []);

  useEffect(() => {
    void (async () => {
      try {
        const [{ canvas: loaded }, { models: list }, { influencers: cast }] =
          await Promise.all([api.canvas(canvasId), api.models(), api.influencers()]);
        setCanvas(loaded);
        setModels(list);
        setCharacters(cast);
      } catch (cause) {
        setError(
          cause instanceof Error ? cause.message : "Could not open that canvas.",
        );
      }
    })();
  }, [canvasId]);

  const save = useCallback((next: Canvas) => {
    if (saveTimer.current !== null) window.clearTimeout(saveTimer.current);
    saveTimer.current = window.setTimeout(() => {
      void api.saveCanvas(next.id, { nodes: next.nodes }).catch(() => undefined);
    }, 500);
  }, []);

  /** Rename the canvas and persist it. */
  const commitRename = useCallback(async () => {
    setRenaming(false);
    const name = draftName.trim();
    if (!name || !canvas || name === canvas.name) return;
    setCanvas({ ...canvas, name });
    try {
      await api.saveCanvas(canvas.id, { name });
    } catch (cause) {
      setError(
        cause instanceof Error ? cause.message : "Could not rename this canvas.",
      );
    }
  }, [canvas, draftName]);

  const patchNode = useCallback(
    (id: string, patch: Partial<CanvasNode["data"]>) => {
      setCanvas((current) => {
        if (!current) return current;
        const next: Canvas = {
          ...current,
          nodes: current.nodes.map((node) =>
            node.id === id ? { ...node, data: { ...node.data, ...patch } } : node,
          ),
        };
        save(next);
        return next;
      });
    },
    [save],
  );

  const addNode = (kind: CanvasNode["kind"]) => {
    setCanvas((current) => {
      if (!current) return current;
      const node = newNode(
        kind,
        140 + (current.nodes.length % 4) * 300,
        140 + Math.floor(current.nodes.length / 4) * 280,
      );
      const next = { ...current, nodes: [...current.nodes, node] };
      setSelected(node.id);
      void api.saveCanvas(next.id, { nodes: next.nodes }).catch(() => undefined);
      return next;
    });
  };

  const removeNode = (id: string) => {
    setCanvas((current) => {
      if (!current) return current;
      const next: Canvas = {
        ...current,
        nodes: current.nodes
          .filter((node) => node.id !== id)
          .map((node) => ({
            ...node,
            data: {
              ...node.data,
              sourceNodeIds: (node.data.sourceNodeIds ?? []).filter(
                (sourceId) => sourceId !== id,
              ),
            },
          })),
      };
      void api.saveCanvas(next.id, { nodes: next.nodes }).catch(() => undefined);
      return next;
    });
  };

  /** Wire `sourceId` into `targetId`, and persist it. */
  const connect = useCallback((sourceId: string, targetId: string) => {
    if (sourceId === targetId) return;
    setCanvas((current) => {
      if (!current) return current;
      const target = current.nodes.find((node) => node.id === targetId);
      if (!target) return current;
      const sources = target.data.sourceNodeIds ?? [];
      if (sources.includes(sourceId)) return current;
      const next: Canvas = {
        ...current,
        nodes: current.nodes.map((node) =>
          node.id === targetId
            ? {
                ...node,
                data: { ...node.data, sourceNodeIds: [...sources, sourceId] },
              }
            : node,
        ),
      };
      // Persist outside the state updater, so the body is never computed
      // during a render.
      void api
        .saveCanvas(next.id, { nodes: next.nodes })
        .catch(() => undefined);
      return next;
    });
  }, []);

  /** Delete the selected wire (source removed from the target's inputs). */
  const deleteSelectedWire = useCallback(() => {
    if (!selectedWire || !canvas) return;
    const target = canvas.nodes.find((node) => node.id === selectedWire.to);
    setSelectedWire(null);
    if (!target) return;
    patchNode(target.id, {
      sourceNodeIds: (target.data.sourceNodeIds ?? []).filter(
        (id) => id !== selectedWire.from,
      ),
    });
  }, [selectedWire, canvas, patchNode]);

  // Delete/Backspace removes the selected wire — unless the user is typing
  // in a prompt box, where those keys must keep editing text.
  useEffect(() => {
    if (!selectedWire) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const t = event.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      ) {
        return;
      }
      event.preventDefault();
      deleteSelectedWire();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedWire, deleteSelectedWire]);

  // ── Port interaction ────────────────────────────────────────────────────

  const portListeners = useRef<(() => void) | null>(null);

  const onPortDown = (
    event: React.PointerEvent<HTMLButtonElement>,
    node: CanvasNode,
    port: PortKind,
  ) => {
    event.preventDefault();
    event.stopPropagation();
    setSelected(node.id);

    pending.current = {
      nodeId: node.id,
      port,
      startX: event.clientX,
      startY: event.clientY,
      dragging: false,
    };

    // The listeners are attached now, not in an effect. A press and a release
    // can happen inside one frame, and an effect would not have run yet.
    const onMove = (move: PointerEvent) => {
      const state = pending.current;
      if (!state) return;
      const moved =
        Math.abs(move.clientX - state.startX) +
        Math.abs(move.clientY - state.startY);
      if (!state.dragging && moved < DRAG_THRESHOLD_PX) return;
      state.dragging = true;

      // Guide coordinates are layout-space (the SVG's space): convert the
      // pointer through zoom + scroll via the inner surface.
      const p = toLayout(move.clientX, move.clientY);
      const under = document.elementFromPoint(move.clientX, move.clientY);
      const port = under?.closest<HTMLElement>("[data-port-node]");
      const nodeEl = under?.closest<HTMLElement>("[data-node-id]");
      setGuide({
        fromId: state.nodeId,
        port: state.port,
        x: p.x,
        y: p.y,
        hoverId:
          port?.getAttribute("data-port-node") ??
          nodeEl?.getAttribute("data-node-id") ??
          null,
      });
    };

    const onUp = (up: PointerEvent) => {
      const state = pending.current;
      pending.current = null;
      setGuide(null);
      portListeners.current?.();
      portListeners.current = null;
      if (!state) return;

      if (!state.dragging) {
        // A click, not a drag.
        if (state.port === "out") {
          setArmed(
            armedRef.current === state.nodeId ? null : state.nodeId,
          );
          setPickSourceFor(null);
        } else if (armedRef.current) {
          connect(armedRef.current, state.nodeId);
          setArmed(null);
          setPickSourceFor(null);
        } else {
          setPickSourceFor((current) =>
            current === state.nodeId ? null : state.nodeId,
          );
        }
        return;
      }

      // A drag: the drop decides the wire.
      const under = document.elementFromPoint(up.clientX, up.clientY);
      const port = under?.closest<HTMLElement>("[data-port-node]");
      const nodeEl = under?.closest<HTMLElement>("[data-node-id]");
      const droppedId =
        port?.getAttribute("data-port-node") ??
        nodeEl?.getAttribute("data-node-id") ??
        null;
      if (!droppedId || droppedId === state.nodeId) return;

      // The direction comes from where the drag started: grabbing an
      // out-dot makes this node the source; grabbing an in-dot makes the
      // dropped node the source. Either way the wire runs forward —
      // right (out) of the source to left (in) of the target — no matter
      // which end the drag began on.
      const sourceId = state.port === "out" ? state.nodeId : droppedId;
      const targetId = state.port === "out" ? droppedId : state.nodeId;
      connect(sourceId, targetId);
    };

    const onCancel = () => {
      pending.current = null;
      setGuide(null);
      portListeners.current?.();
      portListeners.current = null;
    };

    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onCancel);
    portListeners.current = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onCancel);
    };
  };

  useEffect(
    () => () => {
      portListeners.current?.();
    },
    [],
  );

  // ── Node dragging ───────────────────────────────────────────────────────

  const panning = useRef<{
    startX: number;
    startY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);
  const [isPanning, setIsPanning] = useState(false);

  /**
   * Grab-pan: pressing empty canvas drags the whole viewport, so any node
   * can be brought into view (or framed between others) without scrolling
   * bars. Window listeners, like port dragging, so fast moves don't lose
   * the pan outside the surface.
   */
  const startPan = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0 && event.button !== 1) return;
    const surface = surfaceRef.current;
    if (!surface) return;
    if (event.button === 1) event.preventDefault();
    const start = {
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: surface.scrollLeft,
      scrollTop: surface.scrollTop,
    };
    panning.current = start;
    setIsPanning(true);
    const onMove = (move: PointerEvent) => {
      if (!panning.current || !surfaceRef.current) return;
      surfaceRef.current.scrollLeft =
        start.scrollLeft - (move.clientX - start.startX);
      surfaceRef.current.scrollTop =
        start.scrollTop - (move.clientY - start.startY);
    };
    const onUp = () => {
      panning.current = null;
      setIsPanning(false);
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
      window.removeEventListener("pointercancel", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    window.addEventListener("pointercancel", onUp);
  };

  const onNodeDown = (
    event: React.PointerEvent<HTMLDivElement>,
    node: CanvasNode,
  ) => {
    if ((event.target as HTMLElement).closest(".port, button")) return;
    const pos = toLayout(event.clientX, event.clientY);
    dragging.current = {
      id: node.id,
      dx: pos.x - node.x,
      dy: pos.y - node.y,
    };
    setSelected(node.id);
  };

  const onPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    if (guide) return;
    const active = dragging.current;
    if (!active) return;
    const pos = toLayout(event.clientX, event.clientY);
    const x = Math.max(8, pos.x - active.dx);
    const y = Math.max(8, pos.y - active.dy);
    setCanvas((current) =>
      current
        ? {
            ...current,
            nodes: current.nodes.map((node) =>
              node.id === active.id ? { ...node, x, y } : node,
            ),
          }
        : current,
    );
  };

  const onPointerUp = () => {
    const active = dragging.current;
    dragging.current = null;
    if (!active || !canvas) return;
    void api
      .saveCanvas(canvas.id, { nodes: canvas.nodes })
      .catch(() => undefined);
  };

  // ── Running a node ──────────────────────────────────────────────────────

  /** Submit one node and wait for its result. Resolves true on completion. */
  const runAndWait = async (node: CanvasNode): Promise<boolean> => {
    try {
      // Store the job id locally: the debounced autosave persists the whole
      // node, so without this it would overwrite (wipe) the job id the
      // server just stored, and polling could never find the job again.
      const { jobId } = await api.runCanvasNode(canvasId, node.id);
      patchNode(node.id, { jobId });
      return await new Promise<boolean>((resolve) => {
        let attempts = 0;
        const poll = window.setInterval(async () => {
          attempts += 1;
          try {
            const { node: updated } = await api.canvasNode(canvasId, node.id);
            patchNode(node.id, {
              status: updated.data.status,
              error: updated.data.error ?? null,
              output: updated.data.output,
              outputKind: updated.data.outputKind,
            });
            if (updated.data.status === "completed") {
              window.clearInterval(poll);
              resolve(true);
            } else if (updated.data.status === "failed") {
              window.clearInterval(poll);
              resolve(false);
            } else if (attempts >= 200) {
              window.clearInterval(poll);
              patchNode(node.id, {
                status: "failed",
                error: "Timed out waiting for the provider. Run again.",
              });
              resolve(false);
            }
          } catch {
            window.clearInterval(poll);
            patchNode(node.id, {
              status: "failed",
              error: "Lost contact with the server while polling. Run again.",
            });
            resolve(false);
          }
        }, 3000);
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : "The run failed.";
      patchNode(node.id, { status: "failed", error: message });
      setError(message);
      return false;
    }
  };

  const run = async (node: CanvasNode) => {
    setError(null);
    patchNode(node.id, { status: "queued", error: null });
    await runAndWait(node);
  };

  /**
   * Run the whole flow one after another, dependencies first (topological
   * order), so every node sees its upstream node's finished output. Stops
   * at the first failure; single nodes can still be run manually anytime.
   */
  const runAll = async () => {
    if (runningAll || !canvas) return;
    const byId = new Map(canvas.nodes.map((n) => [n.id, n]));
    const order: CanvasNode[] = [];
    const seen = new Set<string>();
    const visiting = new Set<string>();
    const visit = (n: CanvasNode): void => {
      if (seen.has(n.id) || visiting.has(n.id)) return;
      visiting.add(n.id);
      for (const s of n.data.sourceNodeIds ?? []) {
        const src = byId.get(s);
        if (src) visit(src);
      }
      visiting.delete(n.id);
      seen.add(n.id);
      order.push(n);
    };
    canvas.nodes.forEach(visit);
    setRunningAll(true);
    setError(null);
    try {
      for (const node of order) {
        if (node.kind === "text") continue;
        patchNode(node.id, { status: "queued", error: null });
        const ok = await runAndWait(node);
        if (!ok) break;
      }
    } finally {
      setRunningAll(false);
    }
  };

  /** Clear every node's result back to idle (graph stays), ready to re-run. */
  const resetCanvas = async () => {
    if (!canvas || runningAll) return;
    if (
      !window.confirm(
        "Reset the canvas? All generated outputs shown here will be cleared. Prompts, models and wires stay, and files remain in your Library and Pictures.",
      )
    ) {
      return;
    }
    try {
      const { canvas: updated } = await api.resetCanvas(canvas.id);
      setCanvas(updated);
      setSelected(null);
      setSelectedWire(null);
      setError(null);
      toast("Canvas reset — ready to run again");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not reset the canvas.");
    }
  };

  const wires = useMemo(() => {
    if (!canvas) return [];
    const byId = new Map(canvas.nodes.map((node) => [node.id, node]));
    const list: Array<{ from: CanvasNode; to: CanvasNode }> = [];
    for (const node of canvas.nodes) {
      for (const sourceId of node.data.sourceNodeIds ?? []) {
        const source = byId.get(sourceId);
        if (source) list.push({ from: source, to: node });
      }
    }
    return list;
  }, [canvas]);

  /** Measure every port dot and node rect against the inner surface
   *  (scroll-proof: both rects shift together under scrolling). */
  const measurePorts = useCallback(() => {
    const inner = innerRef.current;
    if (!inner || !canvas) return;
    const base = inner.getBoundingClientRect();
    const z = zoomRef.current;
    const next = new Map<string, Pt>();
    inner
      .querySelectorAll<HTMLElement>("[data-port-node]")
      .forEach((el) => {
        const id = el.dataset.portNode;
        const kind = el.dataset.portKind;
        if (!id || !kind) return;
        const r = el.getBoundingClientRect();
        next.set(`${id}:${kind}`, {
          x: (r.left + r.width / 2 - base.left) / z,
          y: (r.top + r.height / 2 - base.top) / z,
        });
      });
    const rects = new Map<string, Rect>();
    inner
      .querySelectorAll<HTMLElement>("[data-node-id]")
      .forEach((el) => {
        const id = el.dataset.nodeId;
        if (!id) return;
        const r = el.getBoundingClientRect();
        rects.set(id, {
          x: (r.left - base.left) / z,
          y: (r.top - base.top) / z,
          w: r.width / z,
          h: r.height / z,
        });
      });
    const key = [
      ...[...next.entries()]
        .map(([k, v]) => `${k}@${Math.round(v.x)},${Math.round(v.y)}`)
        .sort(),
      ...[...rects.entries()]
        .map(([k, v]) => `${k}#${Math.round(v.x)},${Math.round(v.y)},${Math.round(v.w)},${Math.round(v.h)}`)
        .sort(),
    ].join("|");
    if (key !== portsKey.current) {
      portsKey.current = key;
      setPorts(next);
      setNodeRects(rects);
    }
  }, [canvas, videoAspect]);

  useLayoutEffect(() => {
    measurePorts();
  }, [measurePorts, canvas]);

  useEffect(() => {
    const onResize = () => measurePorts();
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [measurePorts]);

  // After a zoom change, restore the anchored layout point to its screen
  // position by adjusting scroll (scrollLeft is in zoomed pixels).
  useEffect(() => {
    const anchor = zoomAnchor.current;
    const surface = surfaceRef.current;
    if (!anchor || !surface) return;
    zoomAnchor.current = null;
    const raf = requestAnimationFrame(() => {
      const now = toLayout(anchor.x, anchor.y);
      surface.scrollLeft += (anchor.before.x - now.x) * zoomRef.current;
      surface.scrollTop += (anchor.before.y - now.y) * zoomRef.current;
    });
    return () => cancelAnimationFrame(raf);
  }, [zoom, toLayout]);

  // Ctrl/Cmd + wheel (incl. trackpad pinch) zooms at the cursor; a plain
  // wheel still scrolls the canvas as before.
  useEffect(() => {
    const el = surfaceRef.current;
    if (!el) return;
    const onWheel = (event: WheelEvent) => {
      if (!event.ctrlKey && !event.metaKey) return;
      event.preventDefault();
      zoomTo(
        zoomRef.current * Math.exp(-event.deltaY * 0.0015),
        event.clientX,
        event.clientY,
      );
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomTo]);

  // Keyboard zoom: + / − / 0 (ignored while typing in a field).
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const t = event.target as HTMLElement | null;
      if (
        t &&
        (t.tagName === "INPUT" ||
          t.tagName === "TEXTAREA" ||
          t.tagName === "SELECT" ||
          t.isContentEditable)
      ) {
        return;
      }
      if (event.key === "+" || event.key === "=") zoomTo(zoomRef.current * 1.25);
      else if (event.key === "-" || event.key === "_") zoomTo(zoomRef.current / 1.25);
      else if (event.key === "0") zoomTo(1);
      else return;
      event.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomTo]);

  /**
   * Connections — rewritten as ONE rule, no straight segments anywhere:
   * every thread (saved wire, drag preview from an out-dot, drag preview
   * from an in-dot) is a smooth cubic between two circle centres, leaving
   * and arriving horizontally so it flows into the dots without a kink.
   */
  const portPoint = (nodeId: string, kind: PortKind, node: CanvasNode): Pt =>
    ports.get(`${nodeId}:${kind}`) ?? {
      x: kind === "out" ? node.x + NODE_WIDTH : node.x,
      y: node.y + NODE_HEIGHT / 2,
    };

  if (error && !canvas) {
    return (
      <main className="page">
        <p className="error">{error}</p>
      </main>
    );
  }
  if (!canvas) {
    return <main className="page muted">Loading…</main>;
  }

  const modelOptions = models.filter(
    (model) =>
      model.available &&
      (model.task.startsWith("text-to-image") ||
        model.task.startsWith("image-to-image") ||
        model.task.startsWith("image-to-video") ||
        model.task.startsWith("text-to-video")),
  );

  const guideNode = guide
    ? canvas.nodes.find((node) => node.id === guide.fromId)
    : undefined;

  return (
    <div className="canvas-wrap">
      <div
        ref={surfaceRef}
        className={`canvas-surface dot-grid${isPanning ? " panning" : ""}`}
        onPointerDown={(event) => {
          // Clicking empty canvas deselects the wire and starts a pan;
          // clicks on nodes, controls, or the wire itself are handled
          // elsewhere.
          const t = event.target as HTMLElement;
          if (
            t.closest("[data-node-id]") ||
            t.closest("button, select, input, textarea") ||
            t.closest(".wire-hit")
          ) {
            return;
          }
          setSelectedWire(null);
          startPan(event);
        }}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerUp}
      >
        <div className="canvas-inner" ref={innerRef} style={{ zoom }}>
          <svg className="canvas-wires" width="100%" height="100%">
            {wires.map(({ from, to }) => {
              const d = routedPath(
                portPoint(from.id, "out", from),
                portPoint(to.id, "in", to),
                canvas.nodes
                  .filter((n) => n.id !== from.id && n.id !== to.id)
                  .map((n) => nodeRects.get(n.id))
                  .filter((r): r is Rect => Boolean(r)),
              );
              const isSelected =
                selectedWire?.from === from.id && selectedWire?.to === to.id;
              return (
                <g
                  key={`${from.id}-${to.id}`}
                  className={`wire-g${isSelected ? " selected" : ""}`}
                >
                  <path
                    className="wire-visual"
                    d={d}
                    fill="none"
                    stroke={isSelected ? "var(--pink-2)" : "rgba(255,45,138,.7)"}
                    strokeWidth={isSelected ? 3.5 : 2}
                  />
                  <path
                    className="wire-hit"
                    d={d}
                    fill="none"
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      setSelectedWire({ from: from.id, to: to.id });
                    }}
                  />
                </g>
              );
            })}
            {guide && guideNode ? (
              <path
                d={curveBetween(
                  portPoint(guide.fromId, guide.port, guideNode),
                  guide.port === "out" ? 1 : -1,
                  { x: guide.x, y: guide.y },
                  guide.port === "out" ? -1 : 1,
                )}
                fill="none"
                stroke="rgba(255,111,181,.95)"
                strokeWidth={2}
                strokeDasharray="6 5"
              />
            ) : null}
          </svg>

          {canvas.nodes.map((node) => {
            const running =
              node.data.status === "queued" || node.data.status === "running";
            const mentions = mentionedCharacters(node.data.prompt ?? "", characters);
            const isHovered = guide?.hoverId === node.id;
            return (
              <div
                key={node.id}
                className={`canvas-node${selected === node.id ? " selected" : ""}${
                  isHovered ? " link-target" : ""
                }`}
                data-node-id={node.id}
                style={{ left: node.x, top: node.y }}
                onPointerDown={(event) => onNodeDown(event, node)}
              >
                <div className="node-head">
                  <span>{node.kind === "video" ? "Video" : "Image"}</span>
                  <div className="row" style={{ gap: 4 }}>
                    <button
                      type="button"
                      className="ghost sm node-link"
                      aria-label={`Link a source into this ${node.kind} node`}
                      title="Link a source node into this one"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => {
                        setPickSourceFor(
                          pickSourceFor === node.id ? null : node.id,
                        );
                        setArmed(null);
                      }}
                    >
                      link
                    </button>
                    <button
                      type="button"
                      className="ghost sm"
                      aria-label="Delete node"
                      onPointerDown={(event) => event.stopPropagation()}
                      onClick={() => removeNode(node.id)}
                    >
                      ×
                    </button>
                  </div>
                </div>

                <div className="node-body">
                  <div
                  className="node-preview"
                  style={
                    node.data.outputKind === "video" && videoAspect[node.id]
                      ? { aspectRatio: String(videoAspect[node.id]) }
                      : undefined
                  }
                >
                    {node.data.output ? (
                      node.data.outputKind === "video" ? (
                        <video
                          src={node.data.output}
                          muted
                          loop
                          playsInline
                          controls
                          onLoadedMetadata={(event) => {
                            const v = event.currentTarget;
                            if (v.videoWidth && v.videoHeight) {
                              setVideoAspect((prev) => ({
                                ...prev,
                                [node.id]: v.videoWidth / v.videoHeight,
                              }));
                            }
                          }}
                        />
                      ) : (
                        <img src={node.data.output} alt="result" />
                      )
                    ) : running ? (
                      <span>Working…</span>
                    ) : (
                      <span>No output yet</span>
                    )}
                  </div>
                  {node.data.output ? (
                    <div className="row" style={{ gap: 6, marginBottom: 6 }}>
                      <DownloadButton
                        url={node.data.output}
                        label={node.data.prompt || node.data.model || node.id}
                      />
                    </div>
                  ) : null}

                  <select
                    value={node.data.model ?? ""}
                    onChange={(event) =>
                      patchNode(node.id, { model: event.target.value })
                    }
                  >
                    {modelOptions.map((entry) => (
                      <option key={entry.key} value={entry.key}>
                        {entry.displayName} · {firstPrice(entry)} cr
                      </option>
                    ))}
                  </select>

                  <MentionInput
                    value={node.data.prompt ?? ""}
                    rows={2}
                    placeholder="Describe what this node makes"
                    characters={characters}
                    onChange={(next) => patchNode(node.id, { prompt: next })}
                    onMention={(character) =>
                      patchNode(node.id, {
                        sourceNodeIds: Array.from(
                          new Set([
                            ...(node.data.sourceNodeIds ?? []),
                            ...canvas.nodes
                              .filter((entry) => entry.data.output === character.image)
                              .map((entry) => entry.id),
                          ]),
                        ),
                      })
                    }
                  />

                  {mentions.length > 0 ? (
                    <div className="row" style={{ gap: 5 }}>
                      {mentions.map((character) => (
                        <span key={character.id} className="chip ok">
                          @{character.handle} · ready
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <div className="row" style={{ gap: 6 }}>
                    <select
                      value={node.data.aspect ?? ""}
                      onChange={(event) =>
                        patchNode(node.id, { aspect: event.target.value })
                      }
                      style={{ flex: 1 }}
                    >
                      {["1:1", "16:9", "9:16", "4:3", "3:4"].map((value) => (
                        <option key={value} value={value}>
                          {value}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="primary sm"
                      onClick={() => void run(node)}
                      disabled={running}
                    >
                      {running ? "…" : "Run"}
                    </button>
                  </div>

                  {node.data.error ? (
                    <p className="error" style={{ margin: 0, fontSize: 12 }}>
                      {node.data.error}
                    </p>
                  ) : null}
                </div>

                <div className="node-ports">
                  <button
                    type="button"
                    className={`port port-in${armed ? " port-armed" : ""}`}
                    data-port-node={node.id}
                    data-port-kind="in"
                    aria-label={`Input of ${node.kind} node`}
                    title="This node's input. Drag onto another node to link them, or click to choose a source."
                    onPointerDown={(event) => onPortDown(event, node, "in")}
                  />
                  <button
                    type="button"
                    className={`port port-out${armed === node.id ? " port-armed" : ""}`}
                    data-port-node={node.id}
                    data-port-kind="out"
                    aria-label={`Output of ${node.kind} node`}
                    title="This node's output. Drag onto another node, or click to pick it as a source."
                    onPointerDown={(event) => onPortDown(event, node, "out")}
                  />
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="canvas-toolbar">
        {error ? (
          <p className="error" style={{ margin: "0 8px 0 0" }}>
            {error}
          </p>
        ) : null}
        <button type="button" className="sm" onClick={() => addNode("image")}>
          + Image node
        </button>
        <button type="button" className="sm" onClick={() => addNode("video")}>
          + Video node
        </button>
        <button
          type="button"
          className="primary sm"
          disabled={runningAll}
          onClick={() => void runAll()}
          title="Run every node in order, one after another (dependencies first). Single nodes still run from their own Run button."
        >
          {runningAll ? "Running…" : "Run all"}
        </button>
        <button
          type="button"
          className="ghost sm"
          disabled={runningAll}
          onClick={() => void resetCanvas()}
          title="Clear every node's result back to idle (prompts, models and wires stay)"
        >
          Reset
        </button>
        {selectedWire ? (
          <button
            type="button"
            className="danger sm"
            onClick={deleteSelectedWire}
            title="Remove the selected wire (or press Delete)"
          >
            Delete wire
          </button>
        ) : null}
        {armed ? (
          <span className="muted small">
            Source picked. Click the left dot on the node that should use it.
          </span>
        ) : pickSourceFor ? (
          <span className="muted small">
            Link from:
            {canvas.nodes
              .filter((entry) => entry.id !== pickSourceFor)
              .map((entry) => (
                <button
                  type="button"
                  key={entry.id}
                  className="chip outline"
                  onPointerDown={(event) => event.stopPropagation()}
                  onClick={() => {
                    connect(entry.id, pickSourceFor);
                    setPickSourceFor(null);
                  }}
                >
                  {entry.kind} node
                </button>
              ))}
          </span>
        ) : (
          <span className="muted small">
            Drag a dot onto another node to link them, drag empty space to
            pan, or click a right dot and then a left dot.
          </span>
        )}
      </div>

      <div className="canvas-hint">
        {renaming ? (
          <input
            ref={nameInput}
            className="canvas-name-input"
            value={draftName}
            onChange={(event) => setDraftName(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void commitRename();
              if (event.key === "Escape") setRenaming(false);
            }}
            onBlur={() => void commitRename()}
            aria-label="Canvas name"
          />
        ) : (
          <button
            type="button"
            className="ghost sm canvas-name"
            title="Rename this canvas"
            onClick={() => {
              setDraftName(canvas.name);
              setRenaming(true);
            }}
          >
            {canvas.name}
          </button>
        )}
        <span>
          {canvas.nodes.length} node{canvas.nodes.length === 1 ? "" : "s"}
        </span>
        <span className="zoom-controls">
          <button
            type="button"
            className="ghost sm zoom-btn"
            onClick={() => zoomTo(zoomRef.current / 1.25)}
            title="Zoom canvas out (−)"
          >
            −
          </button>
          <button
            type="button"
            className="ghost sm zoom-pct"
            onClick={() => zoomTo(1)}
            title="Reset canvas zoom to 100% (0). Ctrl + wheel zooms too."
          >
            {Math.round(zoom * 100)}%
          </button>
          <button
            type="button"
            className="ghost sm zoom-btn"
            onClick={() => zoomTo(zoomRef.current * 1.25)}
            title="Zoom canvas in (+)"
          >
            +
          </button>
        </span>
        {armed ? <span>· source picked</span> : null}
        {guide ? <span>· drop on a node</span> : null}
      </div>    </div>
  );
};
