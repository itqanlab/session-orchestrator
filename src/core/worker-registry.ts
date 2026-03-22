import { randomUUID } from 'node:crypto';
import type { Worker, WorkerStatus, WorkerTokenStats, WorkerCost, WorkerProgress } from '../types.js';

export class WorkerRegistry {
  private workers = new Map<string, Worker>();

  register(opts: {
    label: string;
    pid: number;
    session_id: string;
    jsonl_path: string;
    working_directory: string;
    model: string;
    iterm_session_id: string;
    auto_close: boolean;
  }): Worker {
    const worker: Worker = {
      worker_id: randomUUID(),
      label: opts.label,
      pid: opts.pid,
      session_id: opts.session_id,
      jsonl_path: opts.jsonl_path,
      working_directory: opts.working_directory,
      model: opts.model,
      status: 'running',
      started_at: Date.now(),
      tokens: emptyTokens(),
      cost: emptyCost(),
      progress: emptyProgress(),
      iterm_session_id: opts.iterm_session_id,
      auto_close: opts.auto_close,
    };
    this.workers.set(worker.worker_id, worker);
    return worker;
  }

  get(workerId: string): Worker | undefined {
    return this.workers.get(workerId);
  }

  getBySessionId(sessionId: string): Worker | undefined {
    for (const w of this.workers.values()) {
      if (w.session_id === sessionId) return w;
    }
    return undefined;
  }

  list(filter?: 'active' | 'completed' | 'failed' | 'all'): Worker[] {
    const all = Array.from(this.workers.values());
    if (!filter || filter === 'all') return all;
    if (filter === 'active') return all.filter((w) => w.status === 'running');
    return all.filter((w) => w.status === filter);
  }

  updateStatus(workerId: string, status: WorkerStatus): void {
    const w = this.workers.get(workerId);
    if (w) w.status = status;
  }

  updateSession(workerId: string, sessionId: string): void {
    const w = this.workers.get(workerId);
    if (w) w.session_id = sessionId;
  }

  updateJsonlPath(workerId: string, jsonlPath: string): void {
    const w = this.workers.get(workerId);
    if (w) w.jsonl_path = jsonlPath;
  }

  updateTokens(workerId: string, tokens: WorkerTokenStats): void {
    const w = this.workers.get(workerId);
    if (w) w.tokens = tokens;
  }

  updateCost(workerId: string, cost: WorkerCost): void {
    const w = this.workers.get(workerId);
    if (w) w.cost = cost;
  }

  updateProgress(workerId: string, update: Partial<WorkerProgress>): void {
    const w = this.workers.get(workerId);
    if (w) Object.assign(w.progress, update);
  }

  remove(workerId: string): void {
    this.workers.delete(workerId);
  }
}

function emptyTokens(): WorkerTokenStats {
  return {
    total_input: 0,
    total_output: 0,
    total_cache_creation: 0,
    total_cache_read: 0,
    total_combined: 0,
    context_current_k: 0,
    context_percent: 0,
    compaction_count: 0,
  };
}

function emptyCost(): WorkerCost {
  return { input_usd: 0, output_usd: 0, cache_usd: 0, total_usd: 0 };
}

function emptyProgress(): WorkerProgress {
  return {
    message_count: 0,
    tool_calls: 0,
    files_read: [],
    files_written: [],
    last_action: 'spawned',
    last_action_at: Date.now(),
    elapsed_minutes: 0,
  };
}
