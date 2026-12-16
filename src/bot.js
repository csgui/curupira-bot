import { createHmac, timingSafeEqual, createSign } from 'node:crypto';

export const HELP = '## Curupira — Help\n\nCurupira is a contribution governance bot.\n\n| Command | Description |\n| --- | --- |\n| `/help` | Show available commands. |\n\nVersion 0.1.0 · No contribution policies are enforced yet.';

export function validSignature(raw, signature, secret) {
  if (typeof signature !== 'string' || !/^sha256=[a-f0-9]{64}$/.test(signature)) return false;
  const expected = createHmac('sha256', secret).update(raw).digest();
  return timingSafeEqual(expected, Buffer.from(signature.slice(7), 'hex'));
}

export function appJWT(appId, key, now = Math.floor(Date.now()/1000)) {
  const encode = obj => Buffer.from(JSON.stringify(obj)).toString('base64url');
  const unsigned = `${encode({alg:'RS256',typ:'JWT'})}.${encode({iat:now-60,exp:now+540,iss:String(appId)})}`;
  return `${unsigned}.${createSign('RSA-SHA256').update(unsigned).sign(key,'base64url')}`;
}

export function helpRequested(event, payload) {
  return event === 'issue_comment' && payload?.action === 'created' &&
    payload.comment?.user?.type === 'User' && payload.comment.body?.trim() === '/help';
}

export function githubClient({appId, privateKey, fetchImpl = fetch}) {
  async function post(path, token, body) {
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method:'POST', headers:{Accept:'application/vnd.github+json', Authorization:`Bearer ${token}`, 'X-GitHub-Api-Version':'2026-03-10', 'User-Agent':'curupira/0.1.0', 'Content-Type':'application/json'},
      body: JSON.stringify(body), signal: AbortSignal.timeout(8000), redirect:'error'
    });
    if (!response.ok) throw new Error(`GitHub API returned ${response.status}`);
    return response.json();
  }
  return async function reply(payload) {
    const installation = payload.installation?.id;
    const repo = payload.repository?.id;
    const owner = payload.repository?.owner?.login;
    const name = payload.repository?.name;
    const issue = payload.issue?.number;
    if (![installation,repo,issue].every(n=>Number.isSafeInteger(n)&&n>0) || !owner || !name) throw new Error('Invalid webhook identifiers');
    const {token} = await post(`/app/installations/${installation}/access_tokens`, appJWT(appId,privateKey), {repository_ids:[repo]});
    if (!token) throw new Error('Missing installation token');
    await post(`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}/issues/${issue}/comments`,token,{body:HELP});
  };
}
