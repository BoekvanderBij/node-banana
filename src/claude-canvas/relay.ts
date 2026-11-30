/**
 * Claude Canvas relay (server side). See claude-canvas/PLAN.md.
 *
 * Every open Node Banana tab holds its own canvas; this relay passes batches of ops from
 * Claude's CLI to one tab and the tab's results back. Several tabs can be connected at once,
 * each with its own project: a batch names its tab by project name or path (`target`).
 * State is kept on globalThis because Next.js can load each route module separately in dev.
 */

export interface CanvasOp {
  op: string;
  [key: string]: unknown;
}

export interface OpResult {
  ok: boolean;
  op: string;
  result?: unknown;
  error?: string;
}

interface Client {
  id: string;
  send: (event: string, data: unknown) => void;
  close: () => void;
  connectedAt: number;
  info: Record<string, unknown>;
}

interface Pending {
  resolve: (results: OpResult[]) => void;
  reject: (e: Error) => void;
  timer: ReturnType<typeof setTimeout>;
  clientId: string;
}

interface RelayState {
  clients: Map<string, Client>;
  pending: Map<string, Pending>;
  counter: number;
  active?: Client | null; // the single-tab relay's field; migrated below
}

const g = globalThis as unknown as { __claudeCanvasRelay?: RelayState };
const relay: RelayState = (g.__claudeCanvasRelay ??= {
  clients: new Map(),
  pending: new Map(),
  counter: 0,
});
// A dev server that ran the single-tab relay keeps its old state object across a hot reload
if (!relay.clients) {
  relay.clients = new Map();
  if (relay.active) relay.clients.set(relay.active.id, relay.active);
  delete relay.active;
}

/** An error with the HTTP status the routes should answer with. */
export class RelayError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Registers a tab's stream; returns the function that unregisters exactly this connection. */
export function registerClient(client: Client): () => void {
  relay.clients.set(client.id, client);
  return () => {
    // A tab that reconnected under the same id must not be dropped by its old stream closing
    if (relay.clients.get(client.id) === client) dropClient(client.id, "The tab disconnected before it answered.");
  };
}

function dropClient(id: string, reason: string) {
  relay.clients.delete(id);
  for (const [batchId, p] of relay.pending) {
    if (p.clientId !== id) continue;
    clearTimeout(p.timer);
    relay.pending.delete(batchId);
    p.reject(new RelayError(reason, 504));
  }
}

export function updateClientInfo(id: string, info: Record<string, unknown>) {
  const c = relay.clients.get(id);
  if (c) c.info = { ...c.info, ...info };
}

function describe(c: Client) {
  return { client: c.id, project: c.info.project ?? null, path: c.info.path ?? null, since: new Date(c.connectedAt).toISOString() };
}

function tabs() {
  return [...relay.clients.values()].sort((a, b) => a.connectedAt - b.connectedAt);
}

function listing() {
  return tabs()
    .map((c) => `${c.info.project ?? "(no project)"}${c.info.path ? ` (${c.info.path})` : ""}`)
    .join("; ");
}

const norm = (s: string) => s.trim().replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase();

function matches(c: Client, target: string) {
  const t = norm(target);
  const project = typeof c.info.project === "string" ? norm(c.info.project) : null;
  const path = typeof c.info.path === "string" ? norm(c.info.path) : null;
  return c.id.toLowerCase() === t || project === t || path === t || (path !== null && path.split("/").pop() === t);
}

/** Picks the tab a batch goes to. Throws a RelayError that says what to pass instead. */
export function pickClient(target?: string | null): { client: Client; warning?: string } {
  const all = tabs();
  if (all.length === 0) throw new RelayError("No Node Banana tab is connected. Open http://localhost:3000.", 409);
  if (!target) {
    if (all.length === 1) return { client: all[0] };
    throw new RelayError(
      `${all.length} Node Banana tabs are connected: ${listing()}. Say which one: nb.py --project <name or path> (or set NB_PROJECT).`,
      409,
    );
  }
  const hits = all.filter((c) => matches(c, target));
  if (hits.length === 0) {
    throw new RelayError(`No connected tab has project "${target}" open. Open tabs: ${listing()}.`, 404);
  }
  const client = hits[hits.length - 1];
  return hits.length === 1
    ? { client }
    : { client, warning: `${hits.length} tabs have "${target}" open; used the newest (${client.id}). Close the others to avoid confusion.` };
}

/** Without target: every tab. With target: the tab a batch would go to, or the error. */
export function status(target?: string | null) {
  const all = tabs().map(describe);
  const base = { connected: all.length > 0, tabs: all };
  if (target) {
    try {
      const { client, warning } = pickClient(target);
      return { ...base, target: describe(client), ...(warning ? { warning } : {}) };
    } catch (e) {
      return { ...base, error: e instanceof Error ? e.message : String(e) };
    }
  }
  // One tab: also at the top level, as the single-tab relay reported it
  return all.length === 1 ? { ...base, ...all[0] } : base;
}

export function sendBatch(
  ops: CanvasOp[],
  timeoutMs = 30000,
  target?: string | null,
): Promise<{ results: OpResult[]; tab: ReturnType<typeof describe>; warning?: string }> {
  let picked: { client: Client; warning?: string };
  try {
    picked = pickClient(target);
  } catch (e) {
    return Promise.reject(e);
  }
  const { client, warning } = picked;
  const batchId = `b${++relay.counter}-${Date.now()}`;
  return new Promise<OpResult[]>((resolve, reject) => {
    const timer = setTimeout(() => {
      relay.pending.delete(batchId);
      reject(new RelayError(`The tab did not answer within ${timeoutMs / 1000} s.`, 504));
    }, timeoutMs);
    relay.pending.set(batchId, { resolve, reject, timer, clientId: client.id });
    try {
      client.send("ops", { batchId, ops });
    } catch {
      dropClient(client.id, `The tab for ${client.info.project ?? client.id} is gone; reload it.`);
    }
  }).then((results) => ({ results, tab: describe(client), ...(warning ? { warning } : {}) }));
}

export function resolveBatch(batchId: string, results: OpResult[], clientId?: string) {
  const p = relay.pending.get(batchId);
  if (!p || (clientId && p.clientId !== clientId)) return false;
  clearTimeout(p.timer);
  relay.pending.delete(batchId);
  p.resolve(results);
  return true;
}
