/**
 * IndexedDB 持久化：剧目工程（剧场/吊点/绞车/编排）存本地浏览器。
 * 库名 WireFlyDB，对象仓 projects，keyPath = id。
 */
import type { Project } from './types';

const DB_NAME = 'wirefly-stage-safety';
const DB_VERSION = 1;
const STORE = 'projects';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE)) {
        db.createObjectStore(STORE, { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbPromise;
}

function tx<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return openDb().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const t = db.transaction(STORE, mode);
        const req = run(t.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

export async function saveProject(project: Project): Promise<void> {
  await tx('readwrite', (s) => s.put(project as unknown as Project));
}

export async function loadProject(id?: string): Promise<Project | null> {
  if (id) {
    const p = await tx<Project | undefined>('readonly', (s) => s.get(id) as IDBRequest<Project | undefined>);
    return p ?? null;
  }
  const all = await tx<Project[]>('readonly', (s) => s.getAll() as IDBRequest<Project[]>);
  if (!all || all.length === 0) return null;
  // 取最近更新
  return all.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))[0];
}

export async function clearProjects(): Promise<void> {
  await tx('readwrite', (s) => s.clear());
}
