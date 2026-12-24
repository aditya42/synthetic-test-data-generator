import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, existsSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { generateBank, masked } from '../apps/api/dist/banking.js';
import { lifecycle } from '../scripts/bank.mjs';

test('deterministic masking preserves joins without publishing raw fields', () => {
  const data = generateBank(7, 20);
  const view = masked(data);
  assert.deepEqual(view, masked(generateBank(7,20)));
  assert.notDeepEqual(view, masked(generateBank(8,20)));
  assert.doesNotMatch(JSON.stringify(view), /LAB-|TEST-|fixture-|Synthetic Customer|C-7-/);
  assert.equal(view.accounts[0].customer, view.customers[0].id);
  assert.equal(view.payments[0].sender, view.accounts[0].id);
  assert.equal(view.accounts.reduce((n,a)=>n+a.balance,0),20000000);
  assert.ok(view.payments.some(p=>p.status==='DECLINED'));
  for(const n of [1,501,2.5,'3']) assert.throws(()=>generateBank(5,n));
});

test('idempotent provisioning, isolated cleanup and cross-database corruption', t => {
  const root = mkdtempSync(join(tmpdir(),'bank-'));
  t.after(()=>rmSync(root,{recursive:true,force:true}));
  const run = (action, name='alpha', seed=4)=>lifecycle(root,name,action,seed,8);
  const report = run('provision');
  assert.deepEqual(report,run('provision'));
  assert.throws(()=>run('provision','alpha',9));
  assert.throws(()=>run('cleanup','../other'));
  run('provision','beta');
  const db = new DatabaseSync(join(root,'alpha','customers.db'));
  db.exec('DELETE FROM customers WHERE rowid=1');
  db.close();
  assert.throws(()=>run('verify'));
  assert.ok(!existsSync(join(root,'alpha','evidence.json')));
  run('cleanup');
  run('cleanup');
  assert.throws(()=>run('verify'));
  assert.deepEqual(report,run('verify','beta'));
  assert.deepEqual(report,run('provision'));
});
