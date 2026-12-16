import { createHmac, timingSafeEqual, createSign } from 'node:crypto';
import { evaluateAuthorization, renderReport, REPORT_MARKER } from './policy.js';

export const HELP = '## Curupira — Help\n\nCurupira is a contribution governance bot.\n\n| Command | Description |\n| --- | --- |\n| `/help` | Show available commands. |\n\nVersion 0.2.0 · PR authorization is running in dry-run mode. No PRs are closed or blocked.';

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

export function authorizationRequested(event, payload) {
  return event === 'pull_request' && ['opened','reopened','edited','ready_for_review'].includes(payload?.action);
}

// Native GitHub links include manually linked issues. No arbitrary references,
// code snippets, user-provided URLs, or commit contents are interpreted.
export const PR_QUERY = `
query CurupiraAuthorization($owner: String!, $name: String!, $number: Int!) {
  repository(owner: $owner, name: $name) {
    nameWithOwner
    pullRequest(number: $number) {
      state
      author { login }
      closingIssuesReferences(first: 100) {
        pageInfo { hasNextPage }
        nodes {
          number state repository { nameWithOwner }
          assignees(first: 100) {
            pageInfo { hasNextPage }
            nodes { login }
          }
        }
      }
    }
  }
}`;

export function githubClient({appId, privateKey, fetchImpl = fetch}) {
  async function request(method, path, token, body) {
    const response = await fetchImpl(`https://api.github.com${path}`, {
      method, headers:{Accept:'application/vnd.github+json', Authorization:`Bearer ${token}`, 'X-GitHub-Api-Version':'2026-03-10', 'User-Agent':'curupira/0.2.0', 'Content-Type':'application/json'},
      ...(body === undefined ? {} : {body:JSON.stringify(body)}), signal: AbortSignal.timeout(8000), redirect:'error'
    });
    if (!response.ok) throw new Error(`GitHub API returned ${response.status} (${method} ${path})`);
    return response.json();
  }

  function context(payload, number) {
    const installation = payload.installation?.id;
    const repo = payload.repository?.id;
    const owner = payload.repository?.owner?.login;
    const name = payload.repository?.name;
    if (![installation,repo,number].every(n=>Number.isSafeInteger(n)&&n>0) || !owner || !name) throw new Error('Invalid webhook identifiers');
    return {installation,repo,owner,name,number,path:`/repos/${encodeURIComponent(owner)}/${encodeURIComponent(name)}`};
  }

  async function tokenFor(ctx) {
    const {token} = await request('POST', `/app/installations/${ctx.installation}/access_tokens`, appJWT(appId,privateKey), {repository_ids:[ctx.repo]});
    if (!token) throw new Error('Missing installation token');
    return token;
  }

  // Never update a comment simply because it has our marker: verify the app ID.
  async function findReport(ctx, token) {
    for (let page=1; page<=100; page++) {
      const comments = await request('GET', `${ctx.path}/issues/${ctx.number}/comments?per_page=100&page=${page}`, token);
      if (!Array.isArray(comments)) throw new Error('Invalid comments response');
      const report = comments.find(c => String(c.performed_via_github_app?.id) === String(appId)
        && c.body?.startsWith(REPORT_MARKER+'\n') && Number.isSafeInteger(c.id));
      if (report) return report;
      if (comments.length < 100) return null;
    }
    throw new Error('Comment search limit reached');
  }

  async function audit(payload) {
    const ctx = context(payload,payload.pull_request?.number);
    const token = await tokenFor(ctx);
    const response = await request('POST','/graphql',token,{query:PR_QUERY,variables:{owner:ctx.owner,name:ctx.name,number:ctx.number}});
    if (response.errors?.length || !response.data?.repository?.pullRequest) throw new Error('GitHub could not resolve PR authorization data');
    const repo = response.data.repository;
    const result = evaluateAuthorization(repo.pullRequest,repo.nameWithOwner);
    if (result.status === 'skipped') return result.status;
    const existing = await findReport(ctx,token);
    if (result.status === 'authorized' && !existing) return 'authorized (no report needed)';
    const body = renderReport(result);
    if (existing?.body === body) return result.status + ' (unchanged)';
    if (existing) await request('PATCH',`${ctx.path}/issues/comments/${existing.id}`,token,{body});
    else await request('POST',`${ctx.path}/issues/${ctx.number}/comments`,token,{body});
    return result.status;
  }

  // Serialize events per PR within this single running instance to avoid
  // duplicate reports when a PR is edited immediately after being opened.
  const pending = new Map();
  return async function reply(payload) {
    if (payload.pull_request) {
      const key = `${payload.repository?.id}:${payload.pull_request.number}`;
      const previous = pending.get(key) ?? Promise.resolve();
      const next = previous.catch(()=>{}).then(()=>audit(payload));
      pending.set(key,next);
      try { return await next; }
      finally { if (pending.get(key) === next) pending.delete(key); }
    }
    const ctx = context(payload,payload.issue?.number);
    const token = await tokenFor(ctx);
    await request('POST',`${ctx.path}/issues/${ctx.number}/comments`,token,{body:HELP});
    return 'help posted';
  };
}
