import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rentplus-search-'));
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = path.join(tmp, 'search.db');
process.env.JWT_ACCESS_SECRET = 'test-access-secret-12345678901234567890';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-12345678901234567890';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-1234567890';
process.env.DEMO_MODE = 'true';
process.env.ALLOW_DEMO_SEED = 'true';

const { app } = await import('../src/server.js');
const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;

async function search(qs) {
  const res = await fetch(`${base}/api/properties?${qs}`);
  assert.equal(res.status, 200);
  return res.json();
}

test('home search matches locality, city, property type, amenities and multi-word queries', async (t) => {
  t.after(() => server.close());

  const all = await search('');
  assert.ok(all.items.length > 0);
  assert.equal(all.total, all.items.length);

  const locality = await search('q=Indiranagar');
  assert.equal(locality.items.length, 1);
  assert.equal(locality.items[0].locality, 'Indiranagar');
  assert.equal(locality.query, 'Indiranagar');

  const city = await search('q=Bengaluru');
  assert.equal(city.items.length, all.items.length);

  const type = await search('q=villa');
  assert.equal(type.items.length, 1);
  assert.equal(type.items[0].locality, 'Koramangala');

  const amenity = await search('q=Swimming%20pool');
  assert.equal(amenity.items.length, 1);
  assert.equal(amenity.items[0].locality, 'Hebbal');

  const multi1 = await search('q=Gym%20Indiranagar');
  assert.equal(multi1.items.length, 1);
  assert.equal(multi1.items[0].locality, 'Indiranagar');
  const multi2 = await search('q=Indiranagar%20Gym');
  assert.equal(multi2.items.length, 1);
  assert.equal(multi2.items[0].locality, 'Indiranagar');

  const combined = await search('q=apartment&max=40000&sort=rent_asc');
  assert.ok(combined.items.length >= 1);
  assert.ok(combined.items.every((p) => p.rent <= 40000 && p.property_type === 'apartment'));
  for (let i = 1; i < combined.items.length; i++) {
    assert.ok(combined.items[i].rent >= combined.items[i - 1].rent);
  }
  const sorted = await search('q=apartment&sort=rent_asc');
  assert.ok(sorted.items.length >= 2);
  for (let i = 1; i < sorted.items.length; i++) {
    assert.ok(sorted.items[i].rent >= sorted.items[i - 1].rent);
  }

  const wildcard = await search('q=%25');
  assert.equal(wildcard.items.length, 0);

  const invalidNumbers = await search('min=abc&max=-5&bhk=foo');
  assert.equal(invalidNumbers.items.length, all.items.length);

  const none = await search('q=zzzznotalocality');
  assert.equal(none.items.length, 0);
});
