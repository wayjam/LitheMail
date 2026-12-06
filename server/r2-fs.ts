import { createReadStream } from "node:fs";
import { mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, resolve, sep } from "node:path";
import { Readable } from "node:stream";

async function toUint8Array(value: unknown): Promise<Uint8Array> {
  if (value === null || value === undefined) return new Uint8Array(0);
  if (typeof value === "string") return new TextEncoder().encode(value);
  if (value instanceof Uint8Array) return value;
  if (value instanceof ArrayBuffer) return new Uint8Array(value);
  if (ArrayBuffer.isView(value)) {
    return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  }
  if (value instanceof Blob) {
    return new Uint8Array(await value.arrayBuffer());
  }
  if (value instanceof ReadableStream) {
    const reader = value.getReader();
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value: chunk } = await reader.read();
      if (done) break;
      const buf = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
      chunks.push(buf);
      total += buf.byteLength;
    }
    const merged = new Uint8Array(total);
    let offset = 0;
    for (const c of chunks) {
      merged.set(c, offset);
      offset += c.byteLength;
    }
    return merged;
  }
  throw new Error("Unsupported R2 value type.");
}

export function createFsR2(rootDir: string): R2Bucket {
  const base = resolve(rootDir);

  function safePath(key: string): string {
    const cleaned = key.replace(/^\/+/, "");
    const full = resolve(base, cleaned);
    if (full !== base && !full.startsWith(base + sep)) {
      throw new Error("Invalid storage key.");
    }
    return full;
  }

  const bucket = {
    async put(key: string, value: unknown) {
      const filePath = safePath(key);
      await mkdir(dirname(filePath), { recursive: true });
      const bytes = await toUint8Array(value);
      await writeFile(filePath, bytes);
      return {
        key,
        size: bytes.byteLength,
        etag: "",
        httpEtag: "",
        uploaded: new Date(),
      };
    },

    async get(key: string) {
      const filePath = safePath(key);
      let info: Awaited<ReturnType<typeof stat>>;
      try {
        info = await stat(filePath);
      } catch {
        return null;
      }
      if (!info.isFile()) return null;

      return {
        key,
        size: info.size,
        etag: "",
        httpEtag: "",
        uploaded: info.mtime,
        get body() {
          return Readable.toWeb(createReadStream(filePath)) as ReadableStream<Uint8Array>;
        },
        async arrayBuffer() {
          const buf = await readFile(filePath);
          return buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
        },
        async text() {
          return readFile(filePath, "utf8");
        },
        async json<T>() {
          return JSON.parse(await readFile(filePath, "utf8")) as T;
        },
        async blob() {
          const buf = await readFile(filePath);
          return new Blob([buf]);
        },
      };
    },

    async head(key: string) {
      const filePath = safePath(key);
      try {
        const info = await stat(filePath);
        if (!info.isFile()) return null;
        return { key, size: info.size, etag: "", httpEtag: "", uploaded: info.mtime };
      } catch {
        return null;
      }
    },

    async delete(keys: string | string[]) {
      const list = Array.isArray(keys) ? keys : [keys];
      await Promise.all(
        list.map((key) => rm(safePath(key), { force: true }).catch(() => undefined)),
      );
    },
  };

  return bucket as unknown as R2Bucket;
}
