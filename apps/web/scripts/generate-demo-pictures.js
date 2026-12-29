// Generates self-contained, offline-friendly demo pictures for every RentPlus
// property category: houses, villas, apartments, studios, PGs, hostels,
// co-living and lease properties. Run: node apps/web/scripts/generate-demo-pictures.js
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(here, '../public/demo');
fs.mkdirSync(outDir, { recursive: true });

const CATEGORIES = {
  house: { label: 'Independent House', sky: ['#b9e2ff', '#eaf6ff'], wall: '#f5e6cf', trim: '#c9774b', roof: '#8b4a3b', accent: '#2f855a', style: 'bungalow' },
  villa: { label: 'Luxury Villa', sky: ['#a9d8f5', '#f3f8e9'], wall: '#fbf4e8', trim: '#d2a56c', roof: '#6b4f3a', accent: '#2f855a', style: 'villa' },
  apartment: { label: 'Apartment', sky: ['#9ecdf2', '#e8f4ff'], wall: '#e6edf4', trim: '#2b6cb0', roof: '#4a5568', accent: '#319795', style: 'tower' },
  studio: { label: 'Furnished Studio', sky: ['#c6e3f8', '#f8fafc'], wall: '#f1f5f9', trim: '#0f766e', roof: '#475569', accent: '#0d9488', style: 'compact' },
  pg: { label: 'PG / Paying Guest', sky: ['#bfe3f5', '#fff7ed'], wall: '#fef3e2', trim: '#c05621', roof: '#7b341e', accent: '#dd6b20', style: 'pg' },
  hostel: { label: 'Hostel', sky: ['#b7dcf5', '#f0f9ff'], wall: '#e2e8f0', trim: '#1d4ed8', roof: '#334155', accent: '#3b82f6', style: 'hostel' },
  coliving: { label: 'Co-Living', sky: ['#a7e0df', '#f0fdfa'], wall: '#e6fffa', trim: '#0f766e', roof: '#115e59', accent: '#14b8a6', style: 'coliving' },
  lease: { label: 'Lease Property', sky: ['#bcd6ee', '#f8fafc'], wall: '#dbeafe', trim: '#1e40af', roof: '#1e293b', accent: '#2563eb', style: 'office' },
};

const SCENES = [
  { key: 'exterior', name: 'Exterior view' },
  { key: 'living', name: 'Living & common area' },
  { key: 'bedroom', name: 'Bedroom / rooms' },
  { key: 'amenity', name: 'Amenities & surroundings' },
];

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function header(cat, i, s) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 640" width="960" height="640" role="img" aria-label="${esc(cat.label)} — ${esc(s.name)}">
<defs>
  <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${cat.sky[0]}"/><stop offset="1" stop-color="${cat.sky[1]}"/></linearGradient>
  <linearGradient id="glass" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#bfe9ff" stop-opacity=".95"/><stop offset="1" stop-color="#5fa8d3" stop-opacity=".85"/></linearGradient>
  <linearGradient id="floor" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#e7d7c1"/><stop offset="1" stop-color="#c8a986"/></linearGradient>
  <linearGradient id="shade" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#ffffff" stop-opacity=".22"/><stop offset="1" stop-color="#0f172a" stop-opacity=".16"/></linearGradient>
</defs>
<rect width="960" height="640" fill="url(#sky)"/>
<rect y="470" width="960" height="170" fill="#cfe8d0"/>
<path d="M0 520 Q240 495 480 520 T960 515 L960 640 L0 640Z" fill="#a7d3ac"/>
<text x="28" y="42" font-family="Segoe UI, Arial, sans-serif" font-size="19" font-weight="700" fill="#0f172a" opacity=".55">RentPlus Demo · ${esc(cat.label)}</text>
<text x="28" y="68" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#334155" opacity=".6">${esc(s.name)} · Sample illustration ${i + 1}/4</text>
`;
}

function sunAndClouds(shift = 0) {
  return `<circle cx="${810 - shift}" cy="108" r="46" fill="#fff3b0" opacity=".9"/>
<g fill="#ffffff" opacity=".78"><ellipse cx="${160 + shift}" cy="112" rx="58" ry="22"/><ellipse cx="${196 + shift}" cy="100" rx="38" ry="24"/><ellipse cx="${520 - shift}" cy="86" rx="48" ry="18"/><ellipse cx="${552 - shift}" cy="76" rx="32" ry="20"/></g>`;
}

function tree(x, y, scale = 1, color = '#3f9b67') {
  return `<g transform="translate(${x} ${y}) scale(${scale})"><rect x="-7" y="0" width="14" height="70" rx="4" fill="#7b5333"/><circle cx="0" cy="-18" r="42" fill="${color}"/><circle cx="-30" cy="4" r="30" fill="${color}" opacity=".9"/><circle cx="30" cy="0" r="32" fill="#58b47c" opacity=".9"/></g>`;
}

function windowGrid(x, y, cols, rows, w, h, gapX, gapY, trim) {
  let out = '';
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = x + c * (w + gapX), wy = y + r * (h + gapY);
      out += `<rect x="${wx}" y="${wy}" width="${w}" height="${h}" rx="3" fill="url(#glass)" stroke="${trim}" stroke-width="3"/>
<line x1="${wx + w / 2}" y1="${wy}" x2="${wx + w / 2}" y2="${wy + h}" stroke="${trim}" stroke-width="2"/>
<line x1="${wx}" y1="${wy + h * 0.62}" x2="${wx + w}" y2="${wy + h * 0.62}" stroke="${trim}" stroke-width="2"/>
<rect x="${wx + 4}" y="${wy + h + 3}" width="${w - 8}" height="5" rx="2" fill="${trim}" opacity=".65"/>`;
    }
  }
  return out;
}

function exterior(cat, i) {
  const shift = i * 22;
  let building = '';
  if (cat.style === 'tower' || cat.style === 'office' || cat.style === 'hostel' || cat.style === 'coliving') {
    const h = cat.style === 'tower' ? 410 : cat.style === 'office' ? 370 : 330;
    const top = 500 - h;
    const width = cat.style === 'office' ? 620 : 480;
    const x = (960 - width) / 2 + (i % 2 ? 30 : -20);
    building = `<rect x="${x + 18}" y="${top + 24}" width="${width}" height="${h}" fill="#0f172a" opacity=".12"/>
<rect x="${x}" y="${top}" width="${width}" height="${h}" fill="${cat.wall}" stroke="${cat.trim}" stroke-width="4"/>
<rect x="${x}" y="${top}" width="${width}" height="18" fill="${cat.roof}"/>
${windowGrid(x + 28, top + 36, 5, cat.style === 'tower' ? 7 : 5, 64, 42, 22, 24, cat.trim)}
<rect x="${x + width / 2 - 34}" y="418" width="68" height="82" fill="${cat.trim}" opacity=".85"/>
<rect x="${x + width / 2 - 24}" y="428" width="48" height="62" fill="url(#glass)"/>
<text x="${x + 24}" y="${top - 14}" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="${cat.trim}">${esc(cat.label)} · Bengaluru</text>`;
  } else if (cat.style === 'compact') {
    const x = 250 + shift;
    building = `<rect x="${x + 16}" y="196" width="460" height="310" fill="#0f172a" opacity=".12"/>
<rect x="${x}" y="180" width="460" height="320" fill="${cat.wall}" stroke="${cat.trim}" stroke-width="4"/>
<rect x="${x - 12}" y="166" width="484" height="22" rx="4" fill="${cat.roof}"/>
${windowGrid(x + 36, 214, 3, 3, 92, 62, 30, 26, cat.trim)}
<rect x="${x + 356}" y="396" width="70" height="104" fill="${cat.trim}"/>
<rect x="${x + 366}" y="406" width="50" height="84" fill="#fef3c7"/>
<text x="${x + 36}" y="154" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="${cat.trim}">${esc(cat.label)} · Studio</text>`;
  } else {
    // Bungalow / villa / PG independent building with pitched roof, balcony and garden
    const x = 190 + (i % 2) * 40;
    const w = cat.style === 'pg' ? 560 : 590;
    building = `<rect x="${x + 18}" y="222" width="${w}" height="280" fill="#0f172a" opacity=".12"/>
<rect x="${x}" y="205" width="${w}" height="295" fill="${cat.wall}" stroke="${cat.trim}" stroke-width="4"/>
<polygon points="${x - 30},210 ${x + w / 2},112 ${x + w + 30},210" fill="${cat.roof}"/>
<polygon points="${x + 20},205 ${x + w / 2},128 ${x + w - 20},205" fill="${cat.trim}" opacity=".35"/>
${windowGrid(x + 42, 238, 3, 2, 92, 66, 46, 28, cat.trim)}
<rect x="${x + w / 2 - 44}" y="376" width="88" height="124" rx="3" fill="${cat.trim}"/>
<rect x="${x + w / 2 - 34}" y="386" width="68" height="104" fill="#fef3c7"/>
<circle cx="${x + w / 2 + 26}" cy="440" r="4" fill="#f59e0b"/>
<rect x="${x + w / 2 - 110}" y="342" width="220" height="10" rx="3" fill="${cat.trim}"/>
${Array.from({ length: 8 }, (_, k) => `<rect x="${x + w / 2 - 100 + k * 26}" y="320" width="5" height="22" fill="${cat.trim}"/>`).join('')}
<text x="${x + 40}" y="96" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="${cat.trim}">${esc(cat.label)} · Bengaluru</text>`;
  }
  return header(cat, i, SCENES[0]) + sunAndClouds(shift) + building +
    `${tree(110 + shift, 500, 1.15)}${tree(850 - shift, 500, 1.05, '#4ca878')}
<rect x="0" y="500" width="960" height="18" fill="#d6d3d1"/>
<path d="M0 545 H960" stroke="#ffffff" stroke-width="4" stroke-dasharray="34 26" opacity=".8"/>
<rect x="0" y="500" width="960" height="140" fill="url(#shade)" opacity=".18"/></svg>`;
}

function living(cat, i) {
  const hue = i % 2 ? '#f8fafc' : '#fef9f0';
  const sofa = cat.style === 'office' ? '#2563eb' : cat.accent;
  return header(cat, i, SCENES[1]) +
`<rect width="960" height="640" fill="${hue}"/>
<rect y="450" width="960" height="190" fill="url(#floor)"/>
<rect x="80" y="70" width="300" height="230" rx="6" fill="url(#glass)" stroke="${cat.trim}" stroke-width="10"/>
<line x1="230" y1="70" x2="230" y2="300" stroke="${cat.trim}" stroke-width="7"/>
<line x1="80" y1="205" x2="380" y2="205" stroke="${cat.trim}" stroke-width="7"/>
<rect x="92" y="300" width="276" height="10" rx="3" fill="${cat.trim}"/>
<rect x="470" y="90" width="230" height="150" rx="6" fill="#fff" stroke="${cat.trim}" stroke-width="8"/>
<rect x="488" y="108" width="194" height="114" fill="${cat.sky[0]}"/>
<circle cx="620" cy="142" r="18" fill="#fde68a"/>
<path d="M488 210 L540 160 L590 202 L636 166 L682 210 Z" fill="${cat.accent}" opacity=".7"/>
${cat.style === 'hostel' || cat.style === 'coliving' ? '' : `<rect x="730" y="100" width="140" height="180" rx="6" fill="#fff" stroke="${cat.trim}" stroke-width="6"/>
<rect x="744" y="114" width="112" height="152" fill="${cat.sky[1]}"/>
<circle cx="800" cy="170" r="34" fill="${cat.accent}" opacity=".45"/>`}
<ellipse cx="470" cy="520" rx="300" ry="70" fill="#f1e4d3" stroke="${cat.trim}" stroke-width="3" opacity=".9"/>
<rect x="250" y="370" width="440" height="96" rx="18" fill="${sofa}"/>
<rect x="250" y="420" width="440" height="56" rx="12" fill="${sofa}" opacity=".82"/>
<rect x="278" y="344" width="180" height="52" rx="12" fill="${sofa}" opacity=".9"/>
<rect x="482" y="344" width="180" height="52" rx="12" fill="${sofa}" opacity=".9"/>
<rect x="282" y="408" width="70" height="42" rx="8" fill="#fef3c7"/>
<rect x="560" y="408" width="70" height="42" rx="8" fill="#fde68a"/>
<rect x="390" y="486" width="160" height="52" rx="8" fill="#8b5a3c"/>
<rect x="404" y="498" width="132" height="28" rx="4" fill="#a97453"/>
${tree(880, 470, 0.55, cat.accent)}
<rect x="0" y="450" width="960" height="190" fill="url(#shade)" opacity=".14"/></svg>`;
}

function bedroom(cat, i) {
  const shared = ['pg', 'hostel', 'coliving'].includes(cat.style);
  const bed = (x, y, w, h, label) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8" fill="${cat.trim}"/>
<rect x="${x + 8}" y="${y + 34}" width="${w - 16}" height="${h - 42}" rx="6" fill="#f8fafc"/>
<rect x="${x + 14}" y="${y + 10}" width="${w / 2 - 22}" height="34" rx="8" fill="#ffffff"/>
<rect x="${x + w / 2 + 8}" y="${y + 10}" width="${w / 2 - 22}" height="34" rx="8" fill="#ffffff"/>
<rect x="${x + 14}" y="${y + 54}" width="${w - 28}" height="62" rx="8" fill="${cat.accent}" opacity=".78"/>
<text x="${x + 14}" y="${y - 12}" font-family="Segoe UI, Arial, sans-serif" font-size="14" fill="#475569">${esc(label)}</text>`;
  return header(cat, i, SCENES[2]) +
`<rect width="960" height="640" fill="#faf7f2"/>
<rect y="452" width="960" height="188" fill="url(#floor)"/>
<rect x="60" y="72" width="250" height="220" rx="6" fill="url(#glass)" stroke="${cat.trim}" stroke-width="9"/>
<line x1="185" y1="72" x2="185" y2="292" stroke="${cat.trim}" stroke-width="6"/>
<rect x="350" y="100" width="190" height="150" rx="6" fill="#fff" stroke="${cat.trim}" stroke-width="7"/>
<rect x="364" y="114" width="162" height="122" fill="${cat.sky[1]}"/>
${shared && cat.style === 'hostel' ? bed(110, 320, 320, 130, 'Lower bunk') + bed(110, 180, 320, 110, 'Upper bunk') + `<rect x="105" y="170" width="8" height="290" fill="${cat.roof}"/><rect x="427" y="170" width="8" height="290" fill="${cat.roof}"/>` + bed(540, 320, 320, 130, 'Second bunk') + bed(540, 180, 320, 110, 'Upper bunk') + `<rect x="535" y="170" width="8" height="290" fill="${cat.roof}"/><rect x="857" y="170" width="8" height="290" fill="${cat.roof}"/>`
    : shared ? bed(110, 320, 330, 140, 'Room 1 · sharing bed') + bed(520, 320, 330, 140, 'Room 2 · sharing bed')
      : bed(210, 300, 520, 175, cat.style === 'office' ? 'Lease office desk & lounge' : 'King bed')}
<rect x="720" y="150" width="150" height="250" rx="6" fill="#e2e8f0" stroke="${cat.trim}" stroke-width="6"/>
<line x1="795" y1="150" x2="795" y2="400" stroke="${cat.trim}" stroke-width="4"/>
<circle cx="780" cy="275" r="5" fill="${cat.trim}"/><circle cx="810" cy="275" r="5" fill="${cat.trim}"/>
${tree(880, 470, 0.5, cat.accent)}
<rect x="0" y="452" width="960" height="188" fill="url(#shade)" opacity=".12"/></svg>`;
}

function amenity(cat, i) {
  const items = {
    house: ['Private terrace & garden', 'Covered parking', 'Power backup'],
    villa: ['Private garden', 'Swimming pool', 'Servant room & parking'],
    apartment: ['Lift & covered parking', 'Gym & clubhouse', '24×7 security'],
    studio: ['High-speed Wi-Fi', 'Modular kitchen', 'Washing machine'],
    pg: ['Home-cooked meals', 'Laundry & housekeeping', 'Wi-Fi & CCTV'],
    hostel: ['Common kitchen & lounge', 'High-speed Wi-Fi', 'Gaming room'],
    coliving: ['Shared workspace', 'Community lounge', 'Housekeeping & Wi-Fi'],
    lease: ['Power backup & lift', 'Fire safety', 'Parking & connectivity'],
  }[cat.style] || ['Wi-Fi', 'Parking', 'Security'];
  const cards = items.map((label, k) => {
    const x = 70 + k * 290;
    const icons = ['M12 3 2 10h3v10h14V10h3L12 3z', 'M4 4h16v16H4z M8 8h8v8H8z', 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20z M12 6v6l4 2'];
    return `<g transform="translate(${x} 190)"><rect width="260" height="270" rx="18" fill="#ffffff" stroke="${cat.trim}" stroke-width="3" opacity=".96"/>
<circle cx="130" cy="96" r="54" fill="${cat.accent}" opacity=".16"/>
<svg x="94" y="60" width="72" height="72" viewBox="0 0 24 24" fill="none" stroke="${cat.trim}" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="${icons[k % icons.length]}"/></svg>
<text x="130" y="198" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="17" font-weight="700" fill="#1e293b">${esc(label)}</text>
<text x="130" y="226" text-anchor="middle" font-family="Segoe UI, Arial, sans-serif" font-size="13" fill="#64748b">Included with this listing</text></g>`;
  }).join('');
  return header(cat, i, SCENES[3]) + sunAndClouds(i * 15) +
`<rect y="470" width="960" height="170" fill="#dff1df"/>
${tree(60, 500, 0.8)}${tree(900, 500, 0.8)}
${cards}
<rect x="70" y="512" width="820" height="76" rx="14" fill="#ffffff" stroke="${cat.trim}" stroke-width="3" opacity=".95"/>
<circle cx="126" cy="550" r="22" fill="${cat.accent}"/>
<path d="M126 536v14l9 6" stroke="#fff" stroke-width="3" fill="none" stroke-linecap="round"/>
<text x="166" y="544" font-family="Segoe UI, Arial, sans-serif" font-size="18" font-weight="700" fill="#0f172a">Verified on RentPlus · ${esc(cat.label)}</text>
<text x="166" y="568" font-family="Segoe UI, Arial, sans-serif" font-size="13" fill="#64748b">Schedule a visit or an in-portal video tour with the owner</text></svg>`;
}

let count = 0;
for (const [key, cat] of Object.entries(CATEGORIES)) {
  SCENES.forEach((scene, i) => {
    const body = scene.key === 'exterior' ? exterior(cat, i)
      : scene.key === 'living' ? living(cat, i)
        : scene.key === 'bedroom' ? bedroom(cat, i)
          : amenity(cat, i);
    fs.writeFileSync(path.join(outDir, `${key}-${i + 1}.svg`), body, 'utf8');
    count++;
  });
}
console.log(`Generated ${count} demo pictures in ${outDir}`);
