export const CONFIG_PATH = '.github/curupira-bot.yml';

export const DEFAULT_POLICY = Object.freeze({
  mode: 'dry-run',
  'require-linked-issue': true,
  'require-open-issue': true,
  'require-author-assignment': true,
  'allow-maintainer-bypass': false,
});

// A deliberately small, strict YAML subset: one mapping with scalar settings.
// No anchors, aliases, tags, quoted values, duplicate keys or implicit coercion.
// Invalid config stops the audit rather than enabling enforcement.
export function parsePolicy(source) {
  if (typeof source !== 'string' || Buffer.byteLength(source) > 16384) {
    throw new Error('Invalid or oversized Curupira-bot configuration');
  }
  const policy = {...DEFAULT_POLICY};
  let section = false;
  const seen = new Set();
  for (const [index, raw] of source.replace(/^\uFEFF/, '').split(/\r?\n/).entries()) {
    const line = raw.replace(/\s+#.*$/, '').trimEnd();
    if (!line.trim() || line.trimStart().startsWith('#')) continue;
    if (line === 'authorization:' && !section) {
      section = true;
      continue;
    }
    const match = /^  ([a-z-]+): +([a-z-]+)$/.exec(line);
    if (!section || !match || !Object.hasOwn(DEFAULT_POLICY, match[1]) || seen.has(match[1])) {
      throw new Error('Invalid Curupira-bot configuration at line ' + (index + 1));
    }
    const [,key,value] = match;
    seen.add(key);
    if (key === 'mode') {
      if (!['disabled','dry-run','enforce'].includes(value)) throw new Error('Invalid authorization mode');
      policy[key] = value;
    } else {
      if (value !== 'true' && value !== 'false') throw new Error('Expected boolean for ' + key);
      policy[key] = value === 'true';
    }
  }
  if (!section) throw new Error('Missing authorization mapping');
  return policy;
}

export function policyFromContent(file) {
  if (file === null) return {...DEFAULT_POLICY};
  if (file?.type !== 'file' || file.encoding !== 'base64' ||
      typeof file.content !== 'string' || !Number.isSafeInteger(file.size) ||
      file.size < 0 || file.size > 16384) throw new Error('Invalid configuration file response');
  const bytes = Buffer.from(file.content, 'base64');
  if (bytes.length !== file.size) throw new Error('Incomplete configuration file');
  return parsePolicy(new TextDecoder('utf-8', {fatal:true}).decode(bytes));
}
