/**
 * Local media storage.
 *
 * Provider URLs are short-lived, so finished media is copied into this
 * service's own storage and served from `/media`. Storage is on disk by
 * default; the same interface can be backed by object storage later.
 */

import { createHash, randomBytes } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { GeneratedAsset } from "../providers/types.js";

const EXTENSIONS: Record<string, string> = {
  "image/png": ".png",
  "image/jpeg": ".jpg",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
};

const extensionFor = (contentType: string | null, url: string): string => {
  const type = contentType?.split(";")[0]?.trim().toLowerCase();
  if (type && EXTENSIONS[type]) return EXTENSIONS[type];
  const match = /\.([a-z0-9]{2,5})(?:\?|$)/i.exec(url);
  return match ? `.${match[1]!.toLowerCase()}` : ".bin";
};

export class LocalStorage {
  private readonly root: string;
  private readonly publicOrigin: string;
  /** Optional user-visible mirror (Pictures\ModelDeck) for generations. */
  private readonly mirrorDir: string | undefined;

  constructor(root: string, publicOrigin: string, mirrorDir?: string) {
    this.root = root;
    this.publicOrigin = publicOrigin.replace(/\/+$/, "");
    this.mirrorDir = mirrorDir;
  }

  private mirrorName(label: string | undefined, tag: string, contentType: string | null, sourceUrl: string): string {
    const now = new Date();
    const pad = (n: number): string => String(n).padStart(2, "0");
    const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
    const safe = (label ?? "image")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40);
    return `${stamp}-${safe || "image"}-${tag}${extensionFor(contentType, sourceUrl)}`;
  }

  /**
   * Best-effort copy of a generation into the user's Pictures folder, so
   * finished work is browsable without the app. Any failure (folder locked,
   * permissions, headless host) is swallowed — mirroring must never fail a
   * generation that already succeeded.
   */
  private async mirror(bytes: Buffer, contentType: string | null, sourceUrl: string, label: string | undefined, tag: string): Promise<void> {
    if (!this.mirrorDir) return;
    try {
      await mkdir(this.mirrorDir, { recursive: true });
      const target = join(this.mirrorDir, this.mirrorName(label, tag, contentType, sourceUrl));
      await writeFile(target, bytes);
    } catch {
      // See docstring: never fail the generation for the mirror.
    }
  }

  private async write(
    bytes: Buffer,
    contentType: string | null,
    sourceUrl: string,
    label?: string,
  ): Promise<GeneratedAsset> {
    const digest = createHash("sha256").update(bytes).digest("hex");
    const name = `${digest.slice(0, 32)}${extensionFor(contentType, sourceUrl)}`;
    const directory = join(this.root, digest.slice(0, 2));
    await mkdir(directory, { recursive: true });
    await writeFile(join(directory, name), bytes);
    await this.mirror(bytes, contentType, sourceUrl, label, digest.slice(0, 8));
    const isVideo =
      (contentType?.startsWith("video/") ?? false) ||
      /\.(mp4|webm|mov)(\?|$)/i.test(sourceUrl);
    return {
      url: `${this.publicOrigin}/media/${digest.slice(0, 2)}/${name}`,
      contentType,
      width: null,
      height: null,
      isVideo,
    };
  }

  /** Copy a provider-hosted asset into local storage. */
  async copyRemote(asset: GeneratedAsset, label?: string): Promise<GeneratedAsset> {
    const response = await fetch(asset.url);
    if (!response.ok) {
      throw new Error(
        `Provider asset fetch failed: HTTP ${response.status} ${response.statusText}`,
      );
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const stored = await this.write(
      bytes,
      asset.contentType ?? response.headers.get("content-type"),
      asset.url,
      label,
    );
    return { ...stored, width: asset.width, height: asset.height };
  }

  /** Store bytes that a provider returned directly. */
  async saveBytes(
    bytes: Buffer,
    contentType: string | null,
    label = "asset",
    mirrorLabel?: string,
  ): Promise<GeneratedAsset> {
    const name = `${label}-${randomBytes(6).toString("hex")}`;
    const directory = join(this.root, "uploads");
    await mkdir(directory, { recursive: true });
    // The extension is appended to the random name; without it every upload
    // would land on the same extension-only filename and overwrite the last.
    const file = join(directory, `${name}${extensionFor(contentType, name)}`);
    await writeFile(file, bytes);
    if (mirrorLabel !== undefined) {
      await this.mirror(bytes, contentType, name, mirrorLabel, name.split("-").pop() ?? "bytes");
    }
    return {
      url: `${this.publicOrigin}/media/uploads/${file.split(/[\\/]/).pop()}`,
      contentType,
      width: null,
      height: null,
      isVideo: (contentType?.startsWith("video/") ?? false),
    };
  }
}
