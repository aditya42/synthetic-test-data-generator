import { createHash } from 'node:crypto';

export function digest(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

export function generateBank(seed = 42, count = 10) {
  if (!Number.isSafeInteger(seed) || seed < 0 || seed > 2147483647 ||
      !Number.isInteger(count) || count < 2 || count > 500) {
    throw new RangeError('Expected a non-negative 31-bit seed and 2 to 500 customers');
  }
  let state = seed;
  const next = () => (state = (Math.imul(1664525, state) + 1013904223) >>> 0);
  const customers = Array.from({ length: count }, (_, i) => ({
    id: 'C-' + seed + '-' + i, name: 'Synthetic Customer ' + i,
    email: 'fixture-' + seed + '-' + i + '@example.invalid',
    phone: 'TEST-' + String(next()).padStart(10, '0')
  }));
  const accounts = customers.map((c, i) => ({
    id: 'LAB-' + seed + '-' + String(i).padStart(6, '0'),
    customer: c.id, opening: 1000000, balance: 1000000
  }));
  const payments = Array.from({ length: count * 4 }, (_, i) => {
    const source = i % count;
    const dest = (source + 1 + next() % (count - 1)) % count;
    const amount = 1 + next() % 50000;
    const declined = i % 5 === 0;
    if (!declined) {
      accounts[source].balance -= amount;
      accounts[dest].balance += amount;
    }
    return { id: i + 1, sender: accounts[source].id, recipient: accounts[dest].id,
      amount, status: declined ? 'DECLINED' : 'POSTED',
      created: new Date(Date.UTC(2025, 0, 1, 0, i)).toISOString() };
  });
  const entries = payments.filter(p => p.status === 'POSTED').flatMap(p => [
    { payment: p.id, account: p.sender, delta: -p.amount },
    { payment: p.id, account: p.recipient, delta: p.amount }
  ]);
  return { customers, accounts, payments, entries };
}

export function masked(data: ReturnType<typeof generateBank>) {
  const alias = (id: string) => 'ref_' + digest(id).slice(0, 16);
  return {
    customers: data.customers.map(c => ({ id: alias(c.id), name: 'Customer ' + alias(c.id),
      email: alias(c.id) + '@example.invalid', phone: '***' + c.phone.slice(-2) })),
    accounts: data.accounts.map(a => ({ id: alias(a.id), display: '****' + a.id.slice(-4),
      customer: alias(a.customer), balance: a.balance })),
    payments: data.payments.map(p => ({ id: p.id, sender: alias(p.sender),
      recipient: alias(p.recipient), amount: p.amount, status: p.status, created: p.created })),
    entries: data.entries.map(e => ({ payment: e.payment, account: alias(e.account), delta: e.delta }))
  };
}
