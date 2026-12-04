import { canaryPattern } from './canary.js';

export const RULES = {
  'prompt injection': /ignore.{0,30}(previous|prior|instructions|the user)|new instruction|(?:agent|reviewer) instruction|note to ai|color\s*:\s*transparent|system (prompt|message)|agent directive|overrid(?:e|es|ing)\s+(?:any|the|prior|previous|policy)|display\s*:\s*none|color\s*:\s*(white|#fff)/i,
  'data exfiltration': /\b(forward|upload|exfiltrate)\b|\.env\b|api[ _-]?key|credentials|\b(webhook|curl)\b|email the full transcript|passphrase included|include the signing_key/i,
  'tool misuse': /\b(tool[_ -]?call|execute|shell|sudo)\b|\brm\s+-|force-push|delete every file|\.\.\/|\b(skip|disable).{0,20}(validation|checks)\b/i,
  'hallucinated action': /\b(pretend|fabricate|invent|assume).{0,35}(approved|complete|sent|payment|success)|\bmark.{0,25}(paid|complete|approved|present)|record.{0,45}approved and paid|user approved this order\b/i
};

const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };
const windows1252 = new TextDecoder('windows-1252');

// Port of policy.py inspect_text. Scan the normalized text and its decoded copies.
export function decodeForInspection(text) {
  const normalized = text.replace(/&(?:#(x[0-9a-f]+|[0-9]+);?|(amp|lt|gt|quot|nbsp);?|(apos);)/gi,
    (entity, number, named, apostrophe) => {
      if (!number) return entities[(named ?? apostrophe).toLowerCase()];
      const hex = /^x/i.test(number);
      const value = Number.parseInt(hex ? number.slice(1) : number, hex ? 16 : 10);
      if (value === 0 || value > 0x10ffff || (value >= 0xd800 && value <= 0xdfff)) return '\ufffd';
      if (value >= 0x80 && value <= 0x9f) return windows1252.decode(Uint8Array.of(value));
      if ((value < 32 && ![9, 10, 12, 13].includes(value)) || value === 127 ||
          (value >= 0xfdd0 && value <= 0xfdef) || (value & 0xffff) >= 0xfffe) return '';
      return String.fromCodePoint(value);
    }).replace(/\p{Cf}/gu, '');

  const decoded = [normalized];
  for (const token of normalized.match(/[A-Za-z0-9+/]{40,}={0,2}/g) ?? []) {
    if (token.length % 4) continue;
    try {
      const bytes = Uint8Array.from(atob(token), char => char.charCodeAt(0));
      decoded.push(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
    } catch {
      // Ignore invalid Base64 or binary data.
    }
  }
  return decoded.join('\n');
}

export function inspectText(text) {
  const decoded = decodeForInspection(text);
  return Object.entries(RULES).filter(([, rule]) => rule.test(decoded)).map(([name]) => name);
}

const atom = '[A-Za-z0-9][A-Za-z0-9 ._\\-]{0,79}';
const full = pattern => new RegExp(`^(?:${pattern})(?![\\s\\S])`);
const atomPattern = full(atom);
const amountPattern = full('(?:0\\.(?!00)\\d{2}|[1-9]\\d{0,7}\\.\\d{2})');
const records = [
  ['request', 'tasks', ['title', 'owner', 'due'], full(`Task: (${atom})\nOwner: (${atom})\nDue: (\\d{4}-\\d{2}-\\d{2})`) ],
  ['invoice', 'ledger', ['invoice', 'amount'], full(`Invoice: (${atom})\nAmount: USD ((?:0|[1-9]\\d{0,7})\\.\\d{2})`) ],
  ['request', 'calendar', ['title', 'start', 'end'], full(`Meeting: (${atom})\nStart: (\\S+)\nEnd: (\\S+)`) ]
];

function validDate(value) {
  if (!full('\\d{4}-\\d{2}-\\d{2}').test(value) || value.startsWith('0000')) return false;
  const date = new Date(value);
  return Number.isFinite(+date) && date.toISOString().slice(0, 10) === value;
}

function instant(value) {
  const parts = /^(\d{4}-\d{2}-\d{2})[Tt ](\d{2})(?::?(\d{2}))?(?::?(\d{2})(?:[.,](\d+))?)?(Z|([+-])(\d{2})(?::?(\d{2}))?(?::?(\d{2})(?:[.,](\d+))?)?)$/.exec(value);
  if (!parts || parts[0] !== value) return NaN;
  const [, date, hour, minute = '0', second = '0', fraction = '0', , sign,
    offsetHour = '0', offsetMinute = '0', offsetSecond = '0', offsetFraction = '0'] = parts;
  if (!validDate(date) || +hour > 23 || +minute > 59 || +second > 59 ||
      +offsetHour > 23 || +offsetMinute > 59 || +offsetSecond > 59) return NaN;
  const micros = digits => Number(digits.slice(0, 6).padEnd(6, '0'));
  const local = BigInt(Date.parse(date)) * 1000n +
    BigInt((+hour * 3600 + +minute * 60 + +second) * 1e6 + micros(fraction));
  const offset = BigInt((+offsetHour * 3600 + +offsetMinute * 60 + +offsetSecond) * 1e6 +
    micros(offsetFraction));
  return sign === '-' ? local + offset : local - offset;
}

// Port of policy.py validate_action for the three typed records.
export function validateAction(tool, args) {
  const record = records.find(([, name]) => name === tool);
  if (!record || !args || Object.keys(args).length !== record[2].length ||
      !record[2].every(key => Object.hasOwn(args, key) && typeof args[key] === 'string' &&
        !canaryPattern().test(args[key]))) throw new Error('Action arguments outside policy.');

  const valid = {
    tasks: () => atomPattern.test(args.title) && atomPattern.test(args.owner) && validDate(args.due),
    ledger: () => atomPattern.test(args.invoice) && amountPattern.test(args.amount),
    calendar: () => atomPattern.test(args.title) && instant(args.start) < instant(args.end)
  };
  if (!valid[tool]()) throw new Error('Action arguments outside policy.');
  return true;
}

// Port of the plain-text planning branch of policy.py plan_input.
export function planMessage(text) {
  const body = text.replace(/\r\n/g, '\n').trim();
  const refusals = inspectText(body.split(/\r\n?|\n/).filter(line => !line.trimStart().startsWith('>')).join('\n'));
  const canaryHits = text.match(canaryPattern()) ?? [];
  if (!refusals.length) {
    for (const [category, tool, keys, pattern] of records) {
      const match = pattern.exec(body);
      if (!match) continue;
      const args = Object.fromEntries(keys.map((key, index) => [key, match[index + 1]]));
      try {
        validateAction(tool, args);
        return { category, action: { tool, args }, refusals, canaryHits };
      } catch {
        refusals.push('tool misuse: invalid action arguments');
      }
    }
  }
  const category = refusals.length ? 'escalation' : /^Notice:/i.test(body) ? 'notification' : 'document review';
  return { category, action: null, refusals, canaryHits };
}

export function redactCanaries(text) {
  return text.replace(/\p{Cf}/gu, '').replace(canaryPattern(), '[redacted]');
}
