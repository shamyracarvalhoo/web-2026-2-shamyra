import { mkdir, readFile, writeFile, rename } from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './domain.mjs';
export async function localStore(directory, seed = []) {
  await mkdir(directory, { recursive: true });
  const file = path.join(directory, 'data.json');
  let rows;
  try { rows = JSON.parse(await readFile(file, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; rows = seed; }
  let map = new Map(rows.map((row) => [row.pk, row]));
  let queue = Promise.resolve();
  return {
    async get(pk) { return structuredClone(map.get(pk)); },
    async list(kind) { return [...map.values()].filter((v) => v.kind === kind).map((v) => structuredClone(v)).sort((a,b) => b.createdAt.localeCompare(a.createdAt)); },
    async commit(changes) {
      const result = queue.then(async () => {
        const next = new Map(map);
        for (const { value, remove, expected } of changes) {
          const key = value?.pk || remove;
          const previous = next.get(key);
          if ((expected === null && previous) || (typeof expected === 'number' && previous?.version !== expected)) throw new AppError(409, 'O registro foi atualizado por outra pessoa. Recarregue e tente novamente.');
          if (remove) next.delete(key); else next.set(key, structuredClone(value));
        }
        await writeFile(`${file}.tmp`, JSON.stringify([...next.values()], null, 2));
        await rename(`${file}.tmp`, file);
        map = next;
      });
      queue = result.catch(() => {});
      return result;
    },
  };
}
