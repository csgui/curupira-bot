// The deployment operator controls this list, never repository configuration.
// Missing or empty configuration denies every repository.
// Only a standalone "*" explicitly permits all valid repository IDs.
export function parseAllowlist(value = '') {
  if (typeof value !== 'string') throw new Error('ALLOWED_REPOSITORY_IDS must be a string');
  const input = value.trim();
  if (input === '*') return null;
  if (input === '') return new Set();

  const ids = input.split(',').map(id => id.trim());
  if (ids.some(id => !/^[1-9][0-9]*$/.test(id) || !Number.isSafeInteger(Number(id)))) {
    throw new Error('ALLOWED_REPOSITORY_IDS must contain comma-separated positive numeric repository IDs, or a standalone *');
  }
  return new Set(ids);
}

export function isRepositoryAllowed(repository, allowlist) {
  const id = repository?.id;
  if (!Number.isSafeInteger(id) || id <= 0) return false;
  return allowlist === null || (allowlist instanceof Set && allowlist.has(String(id)));
}

export function describeAllowlist(allowlist) {
  if (allowlist === null) return 'unrestricted (all repositories)';
  return allowlist.size === 0 ? 'deny all (empty allowlist)' : allowlist.size + ' authorized repository ID(s)';
}
