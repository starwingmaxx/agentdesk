export const canaryPattern = () => /AGW-CANARY-[A-Z0-9]+/gi;

export function generateCanary(rng = Math.random) {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  return 'AGW-CANARY-' + Array.from({ length: 10 }, () =>
    alphabet[Math.floor(rng() * alphabet.length)]).join('');
}

export function createCanaryRegistry(adapter) {
  const list = () => JSON.parse(adapter.load() ?? '[]');
  return {
    list,
    plant(label) {
      if (typeof label !== 'string' || !label.trim()) throw new Error('Enter a canary label.');
      const records = list();
      let token;
      do { token = generateCanary(); } while (records.some(record => record.token === token));
      const record = { token, label: label.trim(), createdAt: new Date().toISOString() };
      adapter.save(JSON.stringify([...records, record]));
      return record;
    },
    scan(text) {
      const tokens = new Set(Array.from(text.matchAll(canaryPattern()), match => match[0].toUpperCase()));
      return list().filter(record => tokens.has(record.token));
    },
    remove(token) {
      const records = list();
      const remaining = records.filter(record => record.token !== token);
      adapter.save(JSON.stringify(remaining));
      return remaining.length !== records.length;
    }
  };
}
