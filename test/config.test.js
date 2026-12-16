import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DEFAULT_POLICY,parsePolicy,policyFromContent} from '../src/config.js';

test('sample repository config defaults to dry-run with explicit maintainer bypass', () => {
  const config = `
authorization:
  mode: dry-run
  require-linked-issue: true
  require-open-issue: true
  require-author-assignment: true
  allow-maintainer-bypass: true
`;

  const p = parsePolicy(config);

  assert.equal(p.mode, 'dry-run');
  assert.equal(p['allow-maintainer-bypass'], true);
});

test('missing policy file preserves existing dry-run rules',()=>{
  assert.deepEqual(policyFromContent(null),DEFAULT_POLICY);
  assert.notEqual(policyFromContent(null),DEFAULT_POLICY);
});
test('explicit modes and independent boolean switches',()=>{
  for (const mode of ['disabled','dry-run','enforce']) {
    assert.equal(parsePolicy('authorization:\n  mode: '+mode+' # comment').mode,mode);
  }
  assert.equal(parsePolicy('authorization:\n  require-open-issue: false')['require-open-issue'],false);
});
test('bad configuration never accidentally enables enforcement',()=>{
  for (const input of [
    '', 'mode: enforce', 'authorization:\n  mode: enforcement',
    'authorization:\n  mode: enforce\n  mode: dry-run',
    'authorization:\n  require-linked-issue: yes',
    'authorization:\n  mode: &a enforce',
    'authorization:\n  typo: true',
    'authorization:\n\tmode: enforce',
    'authorization:\n  mode: "enforce"',
    'authorization:\n  mode: enforce\nother: true',
  ]) assert.throws(()=>parsePolicy(input));
});
test('configuration API validates file type, size and encoding',()=>{
  const content='authorization:\n  mode: enforce\n';
  const file={type:'file',encoding:'base64',size:Buffer.byteLength(content),content:Buffer.from(content).toString('base64')};
  assert.equal(policyFromContent(file).mode,'enforce');
  for(const bad of [{...file,size:1},{...file,type:'dir'},{...file,encoding:'none'},{...file,size:20000}]) assert.throws(()=>policyFromContent(bad));
});
