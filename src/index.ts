#!/usr/bin/env node

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { WorkerRegistry } from './core/worker-registry.js';
import { JsonlWatcher } from './core/jsonl-watcher.js';
import { launchInIterm, killProcess, closeItermSession, isProcessAlive } from './core/iterm-launcher.js';
import { resolveSessionId, resolveJsonlPath } from './core/jsonl-watcher.js';
import { calculateCost } from './core/token-calculator.js';
import type { HealthStatus } from './types.js';

const DEFAULT_MODEL = process.env['DEFAULT_MODEL'] ?? 'claude-opus-4-6';
const registry = new WorkerRegistry();
const watcher = new JsonlWatcher(registry);

const server = new McpServer({
  name: 'session-orchestrator',
  version: '1.0.0',
});

// --- spawn_worker ---
server.tool(
  'spawn_worker',
  'Spawn a new autonomous Claude Code session in an iTerm2 tab',
  {
    prompt: z.string().describe('Full prompt to send to the worker session'),
    working_directory: z.string().describe('Project directory to run in'),
    label: z.string().describe('Label for the iTerm tab (e.g., "T80-Dashboard")'),
    model: z.string().optional().describe(`Model to use (default: ${DEFAULT_MODEL})`),
    auto_close: z.boolean().optional().describe('Auto-kill and close the iTerm pane when the worker finishes (default: false)'),
  },
  async ({ prompt, working_directory, label, model, auto_close }) => {
    const m = model ?? DEFAULT_MODEL;
    const { pid, itermSessionId } = await launchInIterm({ prompt, workingDirectory: working_directory, label, model: m });

    let sessionId: string | null = null;
    let jsonlPath: string | null = null;
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      sessionId = resolveSessionId(pid);
      if (sessionId) {
        jsonlPath = resolveJsonlPath(sessionId, working_directory);
        if (jsonlPath) break;
      }
    }

    const worker = registry.register({
      label,
      pid,
      session_id: sessionId ?? `pending-${pid}`,
      jsonl_path: jsonlPath ?? '',
      working_directory,
      model: m,
      iterm_session_id: itermSessionId,
      auto_close: auto_close ?? false,
    });

    return {
      content: [{
        type: 'text' as const,
        text: `Worker spawned:\n  ID: ${worker.worker_id}\n  Label: ${label}\n  PID: ${pid}\n  Session: ${sessionId ?? 'pending'}\n  JSONL: ${jsonlPath ?? 'pending'}\n  Auto-close: ${worker.auto_close ? 'yes' : 'no'}`,
      }],
    };
  },
);

// --- list_workers ---
server.tool(
  'list_workers',
  'List all tracked worker sessions with status, tokens, and cost',
  {
    status_filter: z.enum(['active', 'completed', 'failed', 'all']).optional().describe('Filter by status (default: all)'),
  },
  async ({ status_filter }) => {
    const workers = registry.list(status_filter ?? 'all');
    if (workers.length === 0) {
      return { content: [{ type: 'text' as const, text: 'No workers tracked.' }] };
    }

    const lines = workers.map((w) => {
      const elapsed = Math.round((Date.now() - w.started_at) / 60000);
      const totalStr = w.tokens.total_combined >= 1_000_000
        ? `${(w.tokens.total_combined / 1_000_000).toFixed(1)}M`
        : `${Math.round(w.tokens.total_combined / 1000)}k`;
      return [
        `[${w.status.toUpperCase()}] ${w.label}`,
        `  ID: ${w.worker_id} | PID: ${w.pid} | ${elapsed}m`,
        `  Tokens: ${totalStr} | Ctx: ${w.tokens.context_percent}% | Compactions: ${w.tokens.compaction_count}`,
        `  Cost: $${w.cost.total_usd} | Last: ${w.progress.last_action}`,
      ].join('\n');
    });

    return { content: [{ type: 'text' as const, text: lines.join('\n\n') }] };
  },
);

// --- get_worker_stats ---
server.tool(
  'get_worker_stats',
  'Get detailed token usage, cost, progress, and health for a specific worker',
  {
    worker_id: z.string().describe('Worker ID returned by spawn_worker'),
  },
  async ({ worker_id }) => {
    const w = registry.get(worker_id);
    if (!w) return { content: [{ type: 'text' as const, text: `Worker ${worker_id} not found.` }] };

    const health = getHealth(w.pid, w.tokens.context_percent, w.tokens.compaction_count, w.progress.last_action_at);
    const elapsed = Math.round((Date.now() - w.started_at) / 60000);

    const report = [
      `# ${w.label} (${w.status} | ${health})`,
      `PID: ${w.pid} | Elapsed: ${elapsed}m`,
      ``,
      `Tokens: ${w.tokens.total_combined.toLocaleString()} total`,
      `  In: ${w.tokens.total_input.toLocaleString()} | Out: ${w.tokens.total_output.toLocaleString()}`,
      `  Cache: ${w.tokens.total_cache_creation.toLocaleString()} create, ${w.tokens.total_cache_read.toLocaleString()} read`,
      `  Context: ${w.tokens.context_current_k}k (${w.tokens.context_percent}%) | Compactions: ${w.tokens.compaction_count}`,
      ``,
      `Cost: $${w.cost.total_usd} (in: $${w.cost.input_usd}, out: $${w.cost.output_usd}, cache: $${w.cost.cache_usd})`,
      ``,
      `Progress: ${w.progress.message_count} msgs, ${w.progress.tool_calls} tools`,
      `  Read: ${w.progress.files_read.length} files | Written: ${w.progress.files_written.length} files`,
      `  Last: ${w.progress.last_action}`,
    ].join('\n');

    return { content: [{ type: 'text' as const, text: report }] };
  },
);

// --- get_worker_activity ---
server.tool(
  'get_worker_activity',
  'Compact, context-efficient summary of a worker. Minimizes token usage in orchestrator.',
  {
    worker_id: z.string().describe('Worker ID returned by spawn_worker'),
  },
  async ({ worker_id }) => {
    const w = registry.get(worker_id);
    if (!w) return { content: [{ type: 'text' as const, text: `Worker ${worker_id} not found.` }] };

    const alive = isProcessAlive(w.pid);
    const elapsed = Math.round((Date.now() - w.started_at) / 60000);
    const health = getHealth(w.pid, w.tokens.context_percent, w.tokens.compaction_count, w.progress.last_action_at);
    const writes = w.progress.files_written.slice(-5).map((p) => {
      const parts = p.split('/');
      return parts.length > 2 ? `.../${parts.slice(-2).join('/')}` : p;
    });

    const summary = [
      `${w.label} (${w.status}, ${elapsed}m, ${w.tokens.context_percent}% ctx, $${w.cost.total_usd})`,
      `  ${w.progress.message_count} msgs | ${w.progress.tool_calls} tools | ${w.tokens.compaction_count} compactions | ${health}`,
      writes.length > 0 ? `  Writes: ${writes.join(', ')}` : '  No writes yet',
      `  Last: ${w.progress.last_action}`,
    ].join('\n');

    return { content: [{ type: 'text' as const, text: summary }] };
  },
);

// --- kill_worker ---
server.tool(
  'kill_worker',
  'Terminate a worker session (SIGTERM then SIGKILL)',
  {
    worker_id: z.string().describe('Worker ID to terminate'),
    reason: z.string().optional().describe('Reason for termination'),
  },
  async ({ worker_id, reason }) => {
    const w = registry.get(worker_id);
    if (!w) return { content: [{ type: 'text' as const, text: `Worker ${worker_id} not found.` }] };

    const killed = await killProcess(w.pid);
    registry.updateStatus(w.worker_id, 'killed');

    // Close the iTerm pane
    const paneClosed = await closeItermSession(w.iterm_session_id);

    return {
      content: [{
        type: 'text' as const,
        text: `Worker ${w.label} ${killed ? 'terminated' : 'failed to terminate'}.\n  Reason: ${reason ?? 'manual'}\n  Pane closed: ${paneClosed ? 'yes' : 'no'}\n  Final cost: $${w.cost.total_usd} | Tokens: ${w.tokens.total_combined.toLocaleString()} | Ctx: ${w.tokens.context_percent}%`,
      }],
    };
  },
);

function getHealth(pid: number, ctxPct: number, compactions: number, lastAt: number): HealthStatus {
  if (!isProcessAlive(pid)) return 'finished';
  if (compactions >= 2) return 'compacting';
  if (ctxPct > 80) return 'high_context';
  if (Date.now() - lastAt > 120_000) return 'stuck';
  return 'healthy';
}

// Start watcher & connect
watcher.start();
const transport = new StdioServerTransport();
await server.connect(transport);

process.on('SIGINT', () => { watcher.stop(); process.exit(0); });
process.on('SIGTERM', () => { watcher.stop(); process.exit(0); });
