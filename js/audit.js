function cyrb53(value) {
  let first = 0xdeadbeef;
  let second = 0x41c6ce57;
  for (let index = 0; index < value.length; index++) {
    const char = value.charCodeAt(index);
    first = Math.imul(first ^ char, 2654435761);
    second = Math.imul(second ^ char, 1597334677);
  }
  first = Math.imul(first ^ (first >>> 16), 2246822507) ^ Math.imul(second ^ (second >>> 13), 3266489909);
  second = Math.imul(second ^ (second >>> 16), 2246822507) ^ Math.imul(first ^ (first >>> 13), 3266489909);
  return (4294967296 * (2097151 & second) + (first >>> 0)).toString(16).padStart(14, '0');
}

const checksum = ({ prev, seq, ts, type, detail }) => cyrb53(prev + seq + ts + type + JSON.stringify(detail));

export function createAuditTrail(adapter) {
  const entries = () => JSON.parse(adapter.load() ?? '[]');
  return {
    entries,
    append(type, detail) {
      const history = entries();
      const entry = {
        seq: history.length + 1, ts: new Date().toISOString(), type,
        detail: JSON.parse(JSON.stringify(detail)), prev: history.at(-1)?.hash ?? ''
      };
      entry.hash = checksum(entry);
      adapter.save(JSON.stringify([...history, entry]));
      return entry;
    },
    verify() {
      try {
        const history = entries();
        return Array.isArray(history) && history.every((entry, index) =>
          entry.seq === index + 1 && entry.prev === (history[index - 1]?.hash ?? '') &&
          entry.hash === checksum(entry));
      } catch {
        return false;
      }
    }
  };
}
