export function createLocalStorageAdapter(key) {
  return {
    persistent: true,
    load: () => globalThis.localStorage.getItem(key),
    save: value => globalThis.localStorage.setItem(key, value)
  };
}

export function createMemoryAdapter() {
  let value = null;
  return { load: () => value, save: next => { value = next; } };
}

function checkedText(value, field, max) {
  if (typeof value !== 'string' || !value.trim() || value.trim().length > max) {
    throw new Error(`${field} must contain 1–${max} characters.`);
  }
  return value.trim();
}

// Port of GraphMemo store.js. Reads are detached snapshots.
export function createMemoryStore(adapter) {
  const all = () => JSON.parse(adapter.load() ?? '{"nodes":[],"edges":[]}');
  const save = graph => adapter.save(JSON.stringify(graph));

  return {
    all,
    remember({ text, kind = 'fact' }) {
      text = checkedText(text, 'Memory text', 8000);
      if (!['fact', 'event', 'preference'].includes(kind)) throw new Error('Choose a valid memory kind.');
      const graph = all();
      const id = globalThis.crypto?.randomUUID?.() ??
        `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
      const node = { id, text, kind, createdAt: new Date().toISOString() };
      graph.nodes.push(node);
      save(graph);
      return node;
    },
    relate({ fromId, toId, kind }) {
      kind = checkedText(kind, 'Relation kind', 80);
      const graph = all();
      if (fromId === toId) throw new Error('Choose two different memory IDs.');
      if (![fromId, toId].every(id => graph.nodes.some(node => node.id === id))) {
        throw new Error('One or both memory IDs were not found.');
      }
      const existing = graph.edges.find(edge => edge.fromId === fromId && edge.toId === toId && edge.kind === kind);
      if (existing) return existing;
      const edge = { fromId, toId, kind };
      graph.edges.push(edge);
      save(graph);
      return edge;
    },
    recall({ query, depth = 2, limit = 10 }) {
      query = checkedText(query, 'Query', 1000).toLowerCase();
      if (!Number.isInteger(depth) || depth < 0 || depth > 3) throw new Error('Depth must be 0–3.');
      if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error('Limit must be 1–50.');

      const { nodes, edges } = all();
      const matches = nodes.filter(node => node.text.toLowerCase().includes(query))
        .reverse().sort((left, right) => right.createdAt.localeCompare(left.createdAt))
        .slice(0, limit).map(node => ({ ...node, distance: 0 }));
      const seen = new Set(matches.map(node => node.id));
      const byId = new Map(nodes.map(node => [node.id, node]));
      const adjacency = new Map(nodes.map(node => [node.id, []]));
      for (const { fromId, toId, kind } of edges) {
        adjacency.get(fromId).push({ id: toId, kind });
        adjacency.get(toId).push({ id: fromId, kind });
      }
      for (let index = 0; index < matches.length && matches.length < limit; index++) {
        const current = matches[index];
        if (current.distance === depth) break;
        for (const { id, kind } of adjacency.get(current.id)) {
          if (seen.has(id)) continue;
          seen.add(id);
          matches.push({
            ...byId.get(id),
            distance: current.distance + 1,
            path: { ids: [...(current.path?.ids ?? [current.id]), id], kinds: [...(current.path?.kinds ?? []), kind] }
          });
          if (matches.length === limit) break;
        }
      }
      return { matches };
    },
    forget({ id }) {
      const graph = all();
      const nodes = graph.nodes.filter(node => node.id !== id);
      const edges = graph.edges.filter(edge => edge.fromId !== id && edge.toId !== id);
      const deleted = nodes.length !== graph.nodes.length;
      save({ nodes, edges });
      return { id, deleted, removedEdges: graph.edges.length - edges.length };
    },
    health() {
      return { ok: true, backend: 'AgentDesk in-browser graph (GraphMemo semantics)', persistent: adapter.persistent === true };
    }
  };
}
