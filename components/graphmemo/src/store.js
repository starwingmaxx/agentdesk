const { randomUUID } = require('node:crypto');
const { mkdirSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { Database } = require('@relate/relate');

class MemoryError extends Error {}

const fields = 'm.id AS id, m.text AS text, m.kind AS kind, m.createdAt AS createdAt';
const maxDepth = 3;
const traversalQueries = new Map(
  Array.from({ length: maxDepth }, (_, i) => {
    const depth = i + 1;
    return [depth, `
      UNWIND $seedIds AS seedId
      MATCH (s:Memory {id: seedId})
      MATCH p = (s)-[:RELATED*1..${depth}]-(m:Memory)
      WHERE NOT m.id IN $seedIds
      RETURN ${fields}, length(p) AS distance,
        [n IN nodes(p) | n.id] AS ids,
        [r IN relationships(p) | r.kind] AS kinds
      ORDER BY distance, id, ids, kinds
    `];
  })
);

function openStore(path) {
  if (path !== ':memory:') {
    path = resolve(path);
    mkdirSync(dirname(path), { recursive: true });
  }

  const database = Database.open(path);
  const connection = database.connect();
  connection.query(
    'CREATE CONSTRAINT graphmemo_memory_id IF NOT EXISTS FOR (m:Memory) REQUIRE m.id IS UNIQUE'
  );

  function write(cypher, params) {
    const result = connection.query(cypher, params);
    if (path !== ':memory:') database.checkpoint();
    return result;
  }

  return {
    remember({ text, kind = 'fact' }) {
      return write(`
        CREATE (m:Memory {id: $id, text: $text, kind: $kind, createdAt: $createdAt})
        RETURN ${fields}
      `, { id: randomUUID(), text, kind, createdAt: new Date().toISOString() }).single();
    },

    recall({ query, depth = 2, limit = 10 }) {
      const seeds = connection.query(`
        MATCH (m:Memory)
        WHERE toLower(m.text) CONTAINS toLower($query)
        RETURN ${fields}
        ORDER BY createdAt DESC, id
        LIMIT $limit
      `, { query, limit }).rows;

      const matches = seeds.map(memory => ({ ...memory, distance: 0 }));
      if (depth === 0 || seeds.length === 0 || seeds.length === limit) return { matches };

      const paths = connection.query(traversalQueries.get(depth), {
        seedIds: seeds.map(seed => seed.id)
      }).rows;
      const seen = new Set();
      for (const { ids, kinds, ...memory } of paths) {
        if (seen.has(memory.id)) continue;
        seen.add(memory.id);
        matches.push({ ...memory, path: { ids, kinds } });
        if (matches.length === limit) break;
      }
      return { matches };
    },

    relate({ fromId, toId, kind }) {
      if (fromId === toId) throw new MemoryError('Choose two different memory IDs.');
      const { rows } = write(`
        MATCH (a:Memory {id: $fromId}), (b:Memory {id: $toId})
        MERGE (a)-[r:RELATED {kind: $kind}]->(b)
        RETURN a.id AS fromId, b.id AS toId, r.kind AS kind
      `, { fromId, toId, kind });
      if (rows.length === 0) throw new MemoryError('One or both memory IDs were not found.');
      return rows[0];
    },

    forget({ id }) {
      const { deleted } = write(`
        MATCH (m:Memory {id: $id})
        DETACH DELETE m
        RETURN count(*) AS deleted
      `, { id }).single();
      return { id, deleted: Number(deleted) > 0 };
    },

    health() {
      const { ok } = connection.query('RETURN 1 AS ok').single();
      return { ok: Number(ok) === 1, backend: 'Relate', persistent: path !== ':memory:' };
    }
  };
}

module.exports = { openStore, MemoryError, maxDepth };
