import type { WorkerRegistry } from '../core/worker-registry.js';
import { launchInIterm } from '../core/iterm-launcher.js';
import { resolveSessionId, resolveJsonlPath } from '../core/jsonl-watcher.js';

const DEFAULT_MODEL = process.env['DEFAULT_MODEL'] ?? 'claude-opus-4-6';
const BG_MAX_RETRIES = 30;
const BG_RETRY_DELAY = 2000;

export function spawnWorkerTool(registry: WorkerRegistry) {
  return {
    name: 'spawn_worker',
    description: 'Spawn a new autonomous Claude Code session in an iTerm2 tab. Returns worker ID for tracking.',
    inputSchema: {
      type: 'object' as const,
      properties: {
        prompt: { type: 'string', description: 'Full prompt to send to the worker session' },
        working_directory: { type: 'string', description: 'Project directory to run in' },
        label: { type: 'string', description: 'Human-readable label for the tab (e.g., "T80-Dashboard")' },
        model: { type: 'string', description: `Model to use (default: ${DEFAULT_MODEL})` },
        auto_close: { type: 'boolean', description: 'Auto-kill and close the iTerm pane when the worker finishes (default: false)' },
      },
      required: ['prompt', 'working_directory', 'label'],
    },
    handler: async (args: {
      prompt: string;
      working_directory: string;
      label: string;
      model?: string;
      auto_close?: boolean;
    }) => {
      const model = args.model ?? DEFAULT_MODEL;

      const { pid, itermSessionId } = await launchInIterm({
        prompt: args.prompt,
        workingDirectory: args.working_directory,
        label: args.label,
        model,
      });

      // Register immediately with pending session — don't block
      const worker = registry.register({
        label: args.label,
        pid,
        session_id: 'pending',
        jsonl_path: '',
        working_directory: args.working_directory,
        model,
        iterm_session_id: itermSessionId,
        auto_close: args.auto_close ?? false,
      });

      // Resolve session/JSONL in background (non-blocking)
      void resolveSessionInBackground(registry, worker.worker_id, pid, args.working_directory);

      return {
        content: [{
          type: 'text',
          text: [
            `Worker spawned:`,
            `  ID: ${worker.worker_id}`,
            `  Label: ${worker.label}`,
            `  PID: ${pid}`,
            `  Session: pending`,
            `  JSONL: pending`,
            `  Auto-close: ${worker.auto_close ? 'yes' : 'no'}`,
          ].join('\n'),
        }],
      };
    },
  };
}

async function resolveSessionInBackground(
  registry: WorkerRegistry,
  workerId: string,
  pid: number,
  workingDirectory: string,
): Promise<void> {
  for (let i = 0; i < BG_MAX_RETRIES; i++) {
    await new Promise((r) => setTimeout(r, BG_RETRY_DELAY));

    const worker = registry.get(workerId);
    if (!worker || worker.status !== 'running') return;

    if (worker.session_id === 'pending') {
      const sessionId = resolveSessionId(pid);
      if (sessionId) {
        registry.updateSession(workerId, sessionId);
      } else {
        continue;
      }
    }

    const updatedWorker = registry.get(workerId);
    if (updatedWorker && updatedWorker.session_id !== 'pending' && !updatedWorker.jsonl_path) {
      const jsonlPath = resolveJsonlPath(updatedWorker.session_id, workingDirectory);
      if (jsonlPath) {
        registry.updateJsonlPath(workerId, jsonlPath);
        return; // Fully resolved
      }
    }
  }
}
