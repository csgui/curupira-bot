import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { once } from 'node:events';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { parseAllowlist, isRepositoryAllowed, describeAllowlist } from '../src/allowlist.js';
import { makeServer } from '../src/server.js';

test('allowlist parses numeric IDs, whitespace and duplicates', () => {
  assert.deepEqual(parseAllowlist(' 123, 456,123 '), new Set(['123','456']));
  assert.equal(isRepositoryAllowed({id:123}, parseAllowlist('123,456')), true);
  assert.equal(isRepositoryAllowed({id:789}, parseAllowlist('123,456')), false);
  assert.equal(describeAllowlist(parseAllowlist('123,456')), '2 authorized repository ID(s)');
});

test('missing or blank allowlist denies all repositories', () => {
  for (const value of [undefined, '', '  ']) {
    const allowlist = parseAllowlist(value);
    assert.deepEqual(allowlist, new Set());
    assert.equal(isRepositoryAllowed({id:123}, allowlist), false);
    assert.match(describeAllowlist(allowlist), /deny all/);
  }
  assert.equal(isRepositoryAllowed({id:123}, undefined), false);
});

test('only an explicit standalone wildcard allows all valid repository IDs', () => {
  const allowlist = parseAllowlist(' * ');
  assert.equal(allowlist, null);
  assert.equal(isRepositoryAllowed({id:123}, allowlist), true);
  assert.equal(isRepositoryAllowed({id:456}, allowlist), true);
  for (const repo of [undefined, null, {}, {id:0}, {id:-1}, {id:'123'}, {id:1.5}, {id:Number.MAX_SAFE_INTEGER+1}]) {
    assert.equal(isRepositoryAllowed(repo, allowlist), false);
  }
});

test('malformed configuration fails instead of granting unrestricted access', () => {
  for (const value of ['* ,123', '123,*', 'foo/bar', '0', '-1', '1.0', '001', '1e3', '123,', ',123', '123,,456', '9007199254740992', null, 123]) {
    assert.throws(() => parseAllowlist(value), /ALLOWED_REPOSITORY_IDS/);
  }
});

test('production entry point rejects invalid allowlist before reading private key', () => {
  const path = fileURLToPath(new URL('../src/server.js', import.meta.url));
  const result = spawnSync(process.execPath, [path], {
    env: {...process.env, GITHUB_APP_ID:'123', GITHUB_PRIVATE_KEY_PATH:'/not-a-real-key', GITHUB_WEBHOOK_SECRET:'test', ALLOWED_REPOSITORY_IDS:'123,*'},
    encoding:'utf8', timeout:5000
  });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /ALLOWED_REPOSITORY_IDS must contain/);
  assert.doesNotMatch(result.stderr, /ENOENT/);
});

const help = {action:'created', issue:{number:1}, comment:{body:'/help',user:{type:'User'}}};
const opened = {action:'opened',pull_request:{number:2,head:{repo:{id:789}},base:{repo:{id:123}}}};
const assigned = {action:'assigned',issue:{number:1}};
const deliveries = [['issue_comment',help],['pull_request',opened],['issues',assigned]];

async function harness(t, allowlist) {
  const calls = [], logs = [];
  const server = makeServer({
    secret:'test-secret',
    ...(allowlist === undefined ? {} : {allowlist}),
    reply:async (payload,event)=>{calls.push({payload,event});return 'processed';},
    logger:{info:s=>logs.push(s),error:s=>logs.push(s)}
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const url='http://127.0.0.1:'+server.address().port;
  let id=0;
  async function post(event,payload,signature,delivery) {
    const body=JSON.stringify(payload);
    const sig=signature ?? 'sha256='+createHmac('sha256','test-secret').update(body).digest('hex');
    const res=await fetch(url+'/webhook',{method:'POST',body,headers:{
      'x-hub-signature-256':sig,'x-github-event':event,'x-github-delivery':delivery ?? String(++id)
    }});
    return {status:res.status,body:await res.text()};
  }
  return {calls,logs,post,url};
}

test('allowed repository can execute help, PR audit and automatic issue revalidation', async t=>{
  const h=await harness(t,parseAllowlist('123'));
  for(const [event,data] of deliveries) {
    assert.equal((await h.post(event,{...data,repository:{id:123}})).status,202);
  }
  assert.deepEqual(h.calls.map(c=>c.event),deliveries.map(c=>c[0]));
  assert.equal(h.calls[1].payload.pull_request.head.repo.id,789);
});

test('denied repositories cannot execute any bot handler, even with valid signatures',async t=>{
  const h=await harness(t,parseAllowlist('123'));
  for(const [event,data] of deliveries) {
    const result=await h.post(event,{...data,repository:{id:456}});
    assert.deepEqual(result,{status:200,body:'Repository not authorized'});
  }
  assert.equal(h.calls.length,0);
  assert.equal(h.logs.filter(s=>s==='Repository not authorized: 456').length,3);
});

test('a fork ID in the allowlist cannot authorize a different destination repository',async t=>{
  const h=await harness(t,parseAllowlist('789'));
  const result=await h.post('pull_request',{...opened,repository:{id:123}});
  assert.equal(result.body,'Repository not authorized');
  assert.equal(h.calls.length,0);
});

test('a default-deny server keeps its health endpoint available',async t=>{
  const h=await harness(t,undefined);
  assert.equal((await h.post('issue_comment',{...help,repository:{id:123}})).body,'Repository not authorized');
  assert.equal(h.calls.length,0);
  const health=await fetch(h.url+'/health');
  assert.equal(health.status,200);
  assert.equal(await health.text(),'ok');
});

test('signature validation precedes allowlist and wildcard still requires a valid repository',async t=>{
  const h=await harness(t,parseAllowlist('*'));
  assert.equal((await h.post('issue_comment',{...help,repository:{id:123}},'bad')).status,401);
  assert.equal(h.logs.length,0);
  assert.equal((await h.post('issue_comment',help)).body,'Repository not authorized');
  assert.equal((await h.post('issue_comment',{...help,repository:{id:'123'}})).body,'Repository not authorized');
  assert.equal(h.calls.length,0);
  assert.equal((await h.post('issue_comment',{...help,repository:{id:456}})).status,202);
  assert.equal(h.calls.length,1);
});

test('denied deliveries do not reserve deduplication entries; unrelated pings remain ignored',async t=>{
  const h=await harness(t,parseAllowlist('123'));
  assert.equal((await h.post('issue_comment',{...help,repository:{id:456}},undefined,'same')).body,'Repository not authorized');
  assert.equal((await h.post('issue_comment',{...help,repository:{id:123}},undefined,'same')).status,202);
  assert.equal((await h.post('issue_comment',{...help,repository:{id:123}},undefined,'same')).body,'Duplicate');
  assert.equal((await h.post('ping',{})).body,'Ignored');
  assert.equal(h.calls.length,1);
});
