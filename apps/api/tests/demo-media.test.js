import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rentplus-media-'));
process.env.NODE_ENV = 'test';
process.env.SQLITE_DB_PATH = path.join(tmp, 'media.db');
process.env.JWT_ACCESS_SECRET = 'test-access-secret-12345678901234567890';
process.env.JWT_REFRESH_SECRET = 'test-refresh-secret-12345678901234567890';
process.env.MFA_ENCRYPTION_KEY = 'test-mfa-encryption-key-1234567890';
process.env.DEMO_MODE = 'true';
process.env.ALLOW_DEMO_SEED = 'true';

const { app } = await import('../src/server.js');
const { db, upgradeDemoPhotos } = await import('../src/db.js');
const {
  MAP_CATEGORIES, directionsLink, googleMapsSearchUrl, mapEmbed, mapEmbedForListings, mapsLink,
} = await import('../../web/src/format.js');

const server = app.listen(0);
await new Promise((r) => server.once('listening', r));
const base = `http://127.0.0.1:${server.address().port}`;
const fetchJson = async (qs) => {
  const r = await fetch(`${base}/api/properties?${qs}`);
  assert.equal(r.status, 200);
  return r.json();
};

const demoDir = path.resolve('../web/public/demo/real');

test('every seeded listing has bundled, category-specific demo pictures', async () => {
  const { items } = await fetchJson('');
  assert.ok(items.length >= 9);
  const expected = {
    apartment: 'apartment', villa: 'villa', house: 'house', studio: 'studio',
    pg: 'pg', hostel: 'hostel', lease: 'lease',
  };
  const seen = new Set();
  for (const p of items) {
    assert.ok(p.photos.length > 0, `${p.title} has no photos`);
    const cat = /co-?living/i.test(`${p.title} ${p.description}`) ? 'coliving' : (expected[p.property_type] || 'house');
    seen.add(cat);
    p.photos.forEach((src, i) => {
      assert.equal(src, `/demo/real/${cat}-${i + 1}.jpg`, `${p.title} photo ${i + 1}`);
      const file = path.join(demoDir, `${cat}-${i + 1}.jpg`);
      assert.equal(fs.existsSync(file), true, `missing demo picture ${file}`);
      const jpg = fs.readFileSync(file);
      assert.equal(jpg[0], 0xff, `${file} is not a JPEG`);
      assert.equal(jpg[1], 0xd8, `${file} is not a JPEG`);
      assert.ok(jpg.length > 20000, `${file} is too small to be a real photograph`);
    });
  }
  for (const cat of ['house', 'apartment', 'pg', 'hostel', 'coliving', 'lease', 'villa', 'studio']) {
    assert.equal(seen.has(cat), true, `no approved listing uses the ${cat} demo picture set`);
  }
  const coliving = items.find((p) => /co-living/i.test(p.title));
  assert.equal(coliving?.photos[0], '/demo/real/coliving-1.jpg');
});

test('upgradeDemoPhotos migrates legacy placeholder URLs and SVG illustrations to real photos', () => {
  const row = db.prepare("SELECT id, property_type, title, description FROM properties LIMIT 1").get();
  assert.ok(row);
  db.prepare('UPDATE properties SET photos = ? WHERE id = ?')
    .run(JSON.stringify(['https://picsum.photos/seed/rentplus-indira-2bhk-1/960/640']), row.id);
  assert.equal(upgradeDemoPhotos(), 1);
  const after = JSON.parse(db.prepare('SELECT photos FROM properties WHERE id = ?').get(row.id).photos);
  assert.ok(after[0].startsWith('/demo/real/') && after[0].endsWith('.jpg'));
  // Earlier vector demo illustrations are upgraded too.
  db.prepare('UPDATE properties SET photos = ? WHERE id = ?')
    .run(JSON.stringify(['/demo/house-1.svg', '/demo/house-2.svg']), row.id);
  assert.equal(upgradeDemoPhotos(), 1);
  const upgraded = JSON.parse(db.prepare('SELECT photos FROM properties WHERE id = ?').get(row.id).photos);
  assert.equal(upgraded.length, 2);
  assert.ok(upgraded.every((s) => s.startsWith('/demo/real/') && s.endsWith('.jpg')));
});

test('search panel covers all categories including houses, apartments, PGs, hostels, co-living and lease', async () => {
  for (const [q, type] of [
    ['Apartment', 'apartment,studio'],
    ['House', 'house,villa'],
    ['PG', 'pg'],
    ['Hostel', 'hostel'],
    ['Co-Living', ''],
    ['Lease', 'lease'],
  ]) {
    const d = await fetchJson(`q=${encodeURIComponent(q)}${type ? `&type=${type}` : ''}`);
    assert.ok(d.items.length > 0, `search "${q}" (${type}) returned no results`);
    assert.ok(d.items.every((p) => p.photos[0].startsWith('/demo/real/') && p.photos[0].endsWith('.jpg')));
  }
  const all = await fetchJson('');
  const byQuery = await fetchJson('q=Indiranagar&sort=rent_asc');
  assert.equal(byQuery.items.length, 1);
  assert.equal(byQuery.items[0].locality, 'Indiranagar');
  assert.equal(all.total, all.items.length);
});

test('Google Maps links and embeds work for every category and listing', async () => {
  assert.equal(MAP_CATEGORIES.length, 5);
  for (const c of MAP_CATEGORIES) {
    const url = googleMapsSearchUrl(c.query);
    assert.ok(url.startsWith('https://www.google.com/maps/search/?api=1&query='));
  }
  const { items } = await fetchJson('');
  for (const p of items) {
    assert.ok(mapsLink(p).startsWith('https://www.google.com/maps/search/?api=1&query='));
    assert.ok(directionsLink(p).startsWith('https://www.google.com/maps/dir/?api=1&destination='));
    assert.ok(mapEmbed(p).includes('maps.google.com/maps?q=') || mapEmbed(p).includes('google.com/maps/embed/v1/place'));
  }
  const embed = mapEmbedForListings(items, items[0]);
  assert.ok(embed.includes('maps.google.com/maps?q=') || embed.includes('maps/embed/v1/map'));
  assert.ok(embed.includes(encodeURIComponent(`${items[0].lat},${items[0].lng}`)));
});

test.after(() => server.close());
