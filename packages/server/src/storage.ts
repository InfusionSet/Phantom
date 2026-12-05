import { mkdir, readFile, rename, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * Small JSON files under the data directory (/config in the container).
 * Writes go to a temp file first and are renamed into place, so a crash or
 * power cut never leaves a half-written file. Writes to one file run one at a
 * time, in the order they were asked for, each from its own temp file, so two
 * saves at once (an action while the body logs its own event) cannot trip over
 * each other.
 */
export class JsonStore {
  /** The last write asked for, per file: the next one waits for it. */
  private readonly pending = new Map<string, Promise<void>>();
  private counter = 0;

  constructor(private readonly dir: string) {}

  async init(): Promise<void> {
    await mkdir(this.dir, { recursive: true });
  }

  private file(name: string): string {
    if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) throw new Error(`bad store name: ${name}`);
    return path.join(this.dir, `${name}.json`);
  }

  async read<T>(name: string): Promise<T | undefined> {
    try {
      return JSON.parse(await readFile(this.file(name), 'utf8')) as T;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
      throw e;
    }
  }

  /** Saves `value` as it is now (later changes to it are not saved by this call). */
  async write(name: string, value: unknown): Promise<void> {
    const target = this.file(name);
    const text = JSON.stringify(value, null, 2) + '\n';
    const tmp = `${target}.${process.pid}.${++this.counter}.tmp`;
    const before = this.pending.get(name) ?? Promise.resolve();
    const mine = before
      .catch(() => undefined) // a failed earlier write does not stop this one
      .then(async () => {
        try {
          await writeFile(tmp, text, 'utf8');
          await rename(tmp, target);
        } catch (e) {
          await rm(tmp, { force: true });
          throw e;
        }
      });
    this.pending.set(name, mine);
    try {
      await mine;
    } finally {
      if (this.pending.get(name) === mine) this.pending.delete(name);
    }
  }
}
