# Session Orchestrator

An MCP server that spawns, monitors, and manages autonomous Claude Code worker sessions. Each worker runs in its own iTerm2 window and is tracked via real-time JSONL log parsing — giving you full visibility into token usage, cost, progress, and health.

Built for multi-agent workflows where an orchestrator (Claude Code) delegates tasks to parallel workers.

## How It Works

```
┌─────────────────────┐
│   Orchestrator      │──── MCP ────┐
│   (Claude Code)     │             │
└─────────────────────┘             ▼
                           ┌─────────────────┐
                           │  Session         │
                           │  Orchestrator    │
                           │  (MCP Server)    │
                           └────────┬────────┘
                                    │
                    ┌───────────────┼───────────────┐
                    ▼               ▼               ▼
             ┌───────────┐   ┌───────────┐   ┌───────────┐
             │  Worker 1  │   │  Worker 2  │   │  Worker 3  │
             │  (iTerm)   │   │  (iTerm)   │   │  (iTerm)   │
             └───────────┘   └───────────┘   └───────────┘
```

1. **Spawn** — The orchestrator calls `spawn_worker` with a prompt, working directory, and label. A new iTerm2 window opens and runs `claude --dangerously-skip-permissions` with the given prompt.

2. **Monitor** — The server watches each worker's JSONL session log in real-time (via chokidar), parsing token usage, tool calls, file reads/writes, and completion status.

3. **Query** — The orchestrator polls `list_workers` or `get_worker_stats` to track progress, cost, and health across all workers.

4. **Auto-close** — When `auto_close: true`, finished workers are automatically terminated and their iTerm windows closed.

## MCP Tools

| Tool | Description |
|------|-------------|
| `spawn_worker` | Launch a new Claude Code session in a dedicated iTerm2 window |
| `list_workers` | List all workers with status, tokens, cost, and last action |
| `get_worker_stats` | Detailed stats for a specific worker (tokens, cost, context %, compactions) |
| `get_worker_activity` | Compact summary optimized for low token usage in orchestrator context |
| `kill_worker` | Terminate a worker (SIGTERM → SIGKILL) and close its iTerm window |

## Setup

### Prerequisites

- macOS with [iTerm2](https://iterm2.com/) installed
- [Claude Code CLI](https://docs.anthropic.com/en/docs/claude-code) installed and authenticated
- Node.js 20+

### Install

```bash
npm install
npm run build
```

### Configure as MCP Server

Add to your Claude Code MCP config (`.mcp.json` or `settings.json`):

```json
{
  "mcpServers": {
    "session-orchestrator": {
      "command": "node",
      "args": ["/path/to/session-orchestrator/dist/index.js"]
    }
  }
}
```

## Usage

From an orchestrator Claude Code session:

```
Spawn a worker:
  spawn_worker({
    prompt: "Implement the login page",
    working_directory: "/path/to/project",
    label: "T1-Login",
    auto_close: true
  })

Check progress:
  list_workers()

Get details:
  get_worker_stats({ worker_id: "..." })

Kill a stuck worker:
  kill_worker({ worker_id: "...", reason: "stuck" })
```

## Environment Variables

| Variable | Default | Description |
|----------|---------|-------------|
| `DEFAULT_MODEL` | `claude-opus-4-6` | Model used for spawned workers |

## Architecture

```
src/
├── index.ts                  # MCP server setup and tool registration
├── types.ts                  # TypeScript interfaces
├── core/
│   ├── iterm-launcher.ts     # AppleScript-based iTerm2 window management
│   ├── jsonl-watcher.ts      # Real-time JSONL session log parser
│   ├── token-calculator.ts   # Token-to-cost calculation
│   └── worker-registry.ts    # In-memory worker state management
└── tools/
    ├── spawn-worker.ts       # spawn_worker tool (non-blocking variant)
    ├── list-workers.ts       # list_workers tool
    ├── get-worker-stats.ts   # get_worker_stats tool
    ├── get-worker-activity.ts # get_worker_activity tool
    └── kill-worker.ts        # kill_worker tool
```

## License

MIT
