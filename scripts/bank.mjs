import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, writeFileSync, renameSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { digest, generateBank, masked } from '../apps/api/dist/banking.js';

export function lifecycle(root, run, action, seed = 42, count = 10) {
  if (typeof run !== 'string' || !/^[a-z][a-z0-9-]{0,39}$/.test(run) || !['provision','verify','cleanup'].includes(action))
    throw Error('Invalid action or run');
  const dir = resolve(root, run);
  const evidence = resolve(dir, 'evidence.json');
  mkdirSync(dir, {recursive:true, mode:0o700});
  const db = new DatabaseSync(resolve(dir, 'customers.db'));
  try {
    db.prepare('ATTACH DATABASE ? AS ledger').run(resolve(dir,'ledger.db'));
    db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; BEGIN IMMEDIATE');
    rmSync(evidence, {force:true});
    db.exec(`
      CREATE TABLE IF NOT EXISTS config(seed INTEGER, count INTEGER);
      CREATE TABLE IF NOT EXISTS customers(id TEXT PRIMARY KEY, name TEXT, email TEXT, phone TEXT);
      CREATE TABLE IF NOT EXISTS ledger.accounts(id TEXT PRIMARY KEY, customer TEXT UNIQUE,
        opening INTEGER, balance INTEGER CHECK(balance>=0));
      CREATE TABLE IF NOT EXISTS ledger.payments(id INTEGER PRIMARY KEY, sender TEXT REFERENCES accounts,
        recipient TEXT REFERENCES accounts, amount INTEGER CHECK(amount>0), status TEXT, created TEXT);
      CREATE TABLE IF NOT EXISTS ledger.entries(payment INTEGER REFERENCES payments, account TEXT REFERENCES accounts,
        delta INTEGER, PRIMARY KEY(payment,account));`);
    const saved = db.prepare('SELECT * FROM config').get();
    if (action === 'cleanup') {
      db.exec('DELETE FROM ledger.entries; DELETE FROM ledger.payments; DELETE FROM ledger.accounts; DELETE FROM customers; DELETE FROM config; COMMIT');
      return {cleaned:true};
    }
    if (action === 'verify' && !saved) throw Error('No fixture');
    if (action === 'provision' && saved && (saved.seed !== seed || saved.count !== count))
      throw Error('Run already provisioned with other parameters');
    const data = generateBank(saved?.seed ?? seed, saved?.count ?? count);
    if (!saved) db.prepare('INSERT INTO config VALUES (?,?)').run(seed,count);
    for (const [table, rows] of Object.entries(data)) {
      const name = table === 'customers' ? 'customers' : 'ledger.' + table;
      if (!saved) {
        const insert = db.prepare('INSERT INTO ' + name + ' VALUES (' + Object.keys(rows[0]).map(() => '?').join(',') + ')');
        for (const row of rows) insert.run(...Object.values(row));
      }
      const actual = db.prepare('SELECT * FROM ' + name + ' ORDER BY rowid').all();
      if (JSON.stringify(actual) !== JSON.stringify(rows)) throw Error('Fixture drift');
    }
    const broken = db.prepare(`SELECT 1 FROM ledger.accounts a LEFT JOIN customers c ON c.id=a.customer
      WHERE c.id IS NULL OR a.balance<>a.opening+coalesce((SELECT sum(delta) FROM ledger.entries WHERE account=a.id),0)
      UNION ALL SELECT 1 FROM ledger.payments p LEFT JOIN ledger.entries e ON p.id=e.payment GROUP BY p.id
      HAVING count(e.account)<>CASE WHEN p.status='POSTED' THEN 2 ELSE 0 END OR coalesce(sum(delta),0)<>0`).get();
    if (broken || db.prepare('PRAGMA ledger.foreign_key_check').get()) throw Error('Broken relationship');
    const report = {schema:1, currency:'INR', customers:data.customers.length, accounts:data.accounts.length,
      payments:data.payments.length, posted:data.entries.length/2, entries:data.entries.length,
      reconciled:true, maskedDigest:digest(JSON.stringify(masked(data)))};
    db.exec('COMMIT');
    writeFileSync(evidence+'.tmp', JSON.stringify(report,null,2)+'\n', {mode:0o600});
    renameSync(evidence+'.tmp', evidence);
    return report;
  } finally { db.close(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , action, run, seed='42', count='10'] = process.argv;
  try {
    console.log(JSON.stringify(lifecycle('.bank-lab',run,action,Number(seed),Number(count))));
  } catch {
    console.error('Bank fixture operation failed. Check run, parameters and integrity.');
    process.exitCode=1;
  }
}
