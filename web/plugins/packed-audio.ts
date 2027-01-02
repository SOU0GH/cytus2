import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const run = promisify(execFile);
const project = fileURLToPath(new URL("../../", import.meta.url));
const kit = path.join(project, ".local", "oneclick");
const limit = 256 * 1024 * 1024;
const pending = new Map<string, Promise<string>>();
let queue = Promise.resolve();

function python() {
  if (process.env.CYTUS2_PYTHON) return process.env.CYTUS2_PYTHON;
  const bin = process.platform === "win32" ? "Scripts/python.exe" : "bin/python";
  return [path.join(kit, "python", bin), path.join(project, ".venv", bin)].find(fs.existsSync)
    ?? (process.platform === "win32" ? "python.exe" : "python3");
}

export function trimAudioCache(dir: string, current: string, budget = limit) {
  const files = fs.readdirSync(dir)
    .filter((name) => /^[a-f0-9]{64}\.(?:flac|wav)$/.test(name))
    .map((name) => ({ name, ...fs.statSync(path.join(dir, name)) }))
    .sort((a, b) => a.mtimeMs - b.mtimeMs);
  let bytes = files.reduce((n, f) => n + f.size, 0);
  for (const file of files) {
    if (bytes <= budget) break;
    if (file.name === current || !file.size) continue;
    try {
      fs.unlinkSync(path.join(dir, file.name));
      bytes -= file.size;
    } catch { /* An active Windows stream may still hold the file. */ }
  }
}

// Decode at most one bank at a time. Concurrent player, seek and download requests
// for one track share a single atomic render; sendMedia handles normal HTTP ranges.
export async function playbackFile(root: string, dir: string, storage: string): Promise<string> {
  const bank = await fs.promises.realpath(path.resolve(root, storage));
  const base = await fs.promises.realpath(root);
  if (!bank.startsWith(base + path.sep) || !/\.(flac|wav)\.zip$/i.test(bank)) {
    throw new Error("Invalid local audio bank");
  }
  const stat = await fs.promises.stat(bank);
  const key = createHash("sha256").update(JSON.stringify([bank, stat.size, stat.mtimeMs])).digest("hex");
  const file = key + path.extname(bank.slice(0, -4)).toLowerCase();
  const output = path.join(dir, file);
  const existing = pending.get(output);
  if (existing) return existing;
  const render = queue.then(async () => {
    if (fs.existsSync(output) && fs.statSync(output).size > 0) {
      const now = new Date();
      fs.utimesSync(output, now, now);
      return file;
    }
    fs.mkdirSync(dir, { recursive: true });
    await run(python(), ["-I", path.join(project, "tools/packed_audio.py"), bank, output], {
      windowsHide: true, timeout: 120_000,
      env: { ...process.env, PATH: kit + path.delimiter + (process.env.PATH ?? "") },
    });
    trimAudioCache(dir, file);
    return file;
  });
  pending.set(output, render);
  queue = render.then(() => {}, () => {});
  try {
    return await render;
  } finally {
    pending.delete(output);
  }
}
