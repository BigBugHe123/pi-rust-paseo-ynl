import { promises as fs } from "node:fs";
import path from "node:path";

let next = 0;

/** Writes through a temporary file and a rename, so readers never see a partial file. An existing file keeps its mode unless one is provided. */
export async function writeAtomic(file: string, text: string, mode?: number): Promise<void> {
  await fs.mkdir(path.dirname(file), { recursive: true });
  // The temporary name must not end in `.json`: the runner reads every `*.json` in its queues.
  const tmp = `${file}.${process.pid}-${next++}.tmp`;
  const existingMode = mode === undefined
    ? await fs.stat(file).then(
      (stat) => stat.mode & 0o7777,
      (error: NodeJS.ErrnoException) => {
        if (error.code !== "ENOENT") throw error;
        return undefined;
      },
    )
    : undefined;
  const handle = await fs.open(tmp, "wx", mode ?? existingMode);
  try {
    try {
      await handle.writeFile(text);
      if (existingMode !== undefined) await handle.chmod(existingMode);
    } finally {
      await handle.close();
    }
    await fs.rename(tmp, file);
  } catch (error) {
    await fs.rm(tmp, { force: true });
    throw error;
  }
}

export async function readText(file: string): Promise<string | null> {
  try {
    return await fs.readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

/** Pi serializes config edits with an adjacent lock directory. */
export async function withPiConfigLock<T>(file: string, work: () => Promise<T>): Promise<T> {
  const lock = file + ".lock";
  await fs.mkdir(path.dirname(file), { recursive: true, mode: 0o700 });
  try {
    await fs.mkdir(lock, { mode: 0o700 });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "EEXIST") {
      throw new Error(`Pi is updating ${path.basename(file)}. Try again in a moment.`);
    }
    throw error;
  }
  try {
    return await work();
  } finally {
    await fs.rmdir(lock);
  }
}

export async function readJson<T = unknown>(file: string): Promise<T | null> {
  const text = await readText(file);
  if (text === null) return null;
  return JSON.parse(text) as T;
}

/** The last `maxBytes` of a file, starting at a line boundary. */
export async function readTail(file: string, maxBytes: number): Promise<string> {
  let handle: fs.FileHandle;
  try {
    handle = await fs.open(file, "r");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return "";
    throw error;
  }
  try {
    const { size } = await handle.stat();
    const start = Math.max(0, size - maxBytes);
    const buffer = Buffer.alloc(size - start);
    await handle.read(buffer, 0, buffer.length, start);
    const text = buffer.toString("utf8");
    if (start === 0) return text;
    const newline = text.indexOf("\n");
    return newline >= 0 ? text.slice(newline + 1) : text;
  } finally {
    await handle.close();
  }
}

export async function exists(file: string): Promise<boolean> {
  try {
    await fs.access(file);
    return true;
  } catch {
    return false;
  }
}

export async function listDir(dir: string): Promise<string[]> {
  try {
    return await fs.readdir(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return [];
    throw error;
  }
}

/** JSON in the 2-space style pi writes, with a trailing newline. */
export function prettyJson(value: unknown): string {
  return `${JSON.stringify(value, null, 2)}\n`;
}
