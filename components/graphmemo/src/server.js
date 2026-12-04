const { join } = require('node:path');
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const { z } = require('zod');
const { version } = require('../package.json');
const { openStore, MemoryError, maxDepth } = require('./store');

function createServer(store) {
  const server = new McpServer({ name: 'graphmemo', version });
  const id = z.string().uuid();
  const kind = z.string().trim().min(1).max(80);
  const register = (name, description, inputSchema, annotations) => {
    server.registerTool(name, { description, inputSchema, annotations }, async (args) => {
      try {
        const result = store[name](args);
        return {
          structuredContent: result,
          content: [{ type: 'text', text: JSON.stringify(result) }]
        };
      } catch (error) {
        if (!(error instanceof MemoryError)) {
          console.error(`GraphMemo ${name} failed:`, error);
        }
        return {
          isError: true,
          content: [{
            type: 'text',
            text: error instanceof MemoryError ? error.message : 'GraphMemo database operation failed.'
          }]
        };
      }
    });
  };

  register('remember', 'Store a fact, event, or preference and return its ID.', {
    text: z.string().trim().min(1).max(8000),
    kind: z.enum(['fact', 'event', 'preference']).default('fact')
  }, { destructiveHint: false, openWorldHint: false });

  register('recall', 'Find memories by text and follow relationships in either direction.', {
    query: z.string().trim().min(1).max(1000),
    depth: z.number().int().min(0).max(maxDepth).default(2),
    limit: z.number().int().min(1).max(50).default(10)
  }, { readOnlyHint: true, openWorldHint: false });

  register('relate', 'Connect two existing memories with a directed, labeled relationship.', {
    fromId: id,
    toId: id,
    kind
  }, { destructiveHint: false, idempotentHint: true, openWorldHint: false });

  register('forget', 'Delete a memory and all its incident relationships.', { id }, {
    destructiveHint: true, idempotentHint: true, openWorldHint: false
  });

  register('health', 'Run a database query and report the storage mode.', {}, {
    readOnlyHint: true, openWorldHint: false
  });

  return server;
}

if (require.main === module) {
  async function main() {
    const store = openStore(process.env.GRAPHMEMO_DB_PATH || join('data', 'graphmemo.rl'));
    await createServer(store).connect(new StdioServerTransport());
  }

  main().catch(error => {
    console.error('GraphMemo startup failed:', error);
    process.exitCode = 1;
  });
}

module.exports = { createServer };
