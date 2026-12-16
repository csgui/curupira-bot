import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { createPrivateKey } from 'node:crypto';
import { parseAllowlist, isRepositoryAllowed, describeAllowlist } from './allowlist.js';
import { validSignature, helpRequested, authorizationRequested, issueRevalidationRequested, githubClient } from './bot.js';

export function makeServer({secret, reply, allowlist = new Set(), logger = console}) {
  // In-memory deduplication for a single process; bounded and cleared on restart.
  const deliveries = new Map();
  return createServer(async (req,res) => {
    const send = (code,body) => { res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8'}); res.end(body); };
    if (req.method==='GET' && req.url==='/health') return send(200,'ok');
    if (req.method!=='POST' || req.url!=='/webhook') return send(404,'Not found');
    try {
      const chunks=[]; let size=0;
      for await (const chunk of req) {
        size+=chunk.length;
        if(size>1024*1024) { send(413,'Payload too large'); return; }
        chunks.push(chunk);
      }
      const raw=Buffer.concat(chunks);
      if(!validSignature(raw,req.headers['x-hub-signature-256'],secret)) return send(401,'Invalid signature');
      let payload;
      try { payload=JSON.parse(raw); } catch { return send(400,'Invalid JSON'); }
      if(!helpRequested(req.headers['x-github-event'],payload) && !authorizationRequested(req.headers['x-github-event'],payload) && !issueRevalidationRequested(req.headers['x-github-event'],payload)) return send(200,'Ignored');
      // Only process relevant, authenticated deliveries from approved repositories.
      // Check the base repository in the signed payload, not the PR's fork.
      // No dedup cache entry, token generation, or API action for denied events.
      if (!isRepositoryAllowed(payload?.repository, allowlist)) {
        const repositoryId = payload?.repository?.id;
        logger.info('Repository not authorized: ' + (Number.isSafeInteger(repositoryId) && repositoryId > 0 ? repositoryId : 'missing or invalid ID'));
        return send(200,'Repository not authorized');
      }
      const id=req.headers['x-github-delivery'];
      if(typeof id!=='string' || !id) return send(400,'Missing delivery ID');
      if(deliveries.has(id)) return send(200,'Duplicate');
      deliveries.set(id,true);
      if(deliveries.size>10000) deliveries.delete(deliveries.keys().next().value);
      // Acknowledge promptly; errors are logged for manual redelivery.
      send(202,'Accepted');
      try { const result = await reply(payload,req.headers['x-github-event']); logger.info(`Delivery ${id}: ${result ?? "processed"}`); }
      catch(error) { deliveries.delete(id); logger.error(`Delivery ${id} failed: ${error.message}`); }
    } catch(error) { logger.error(error.message); if(!res.headersSent) send(500,'Internal error'); }
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const {GITHUB_APP_ID, GITHUB_PRIVATE_KEY_PATH, GITHUB_WEBHOOK_SECRET, ALLOWED_REPOSITORY_IDS, PORT='3000', HOST='127.0.0.1'}=process.env;
  if(!GITHUB_APP_ID || !GITHUB_PRIVATE_KEY_PATH || !GITHUB_WEBHOOK_SECRET) throw new Error('Missing GitHub App configuration');
  const allowlist=parseAllowlist(ALLOWED_REPOSITORY_IDS);
  const privateKey=createPrivateKey(readFileSync(GITHUB_PRIVATE_KEY_PATH));
  const server=makeServer({secret:GITHUB_WEBHOOK_SECRET,allowlist,reply:githubClient({appId:GITHUB_APP_ID,privateKey})});
  server.listen(Number(PORT),HOST,()=>{
    console.log(`Curupira-bot listening on ${HOST}:${PORT}`);
    console.log(`Repository allowlist: ${describeAllowlist(allowlist)}`);
  });
}
