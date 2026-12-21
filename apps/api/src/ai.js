// Talks to the Python FastAPI AI service. If it is offline, uses a built-in
// fallback that mirrors the Python logic, so every flow keeps working.
import { config } from './config.js';

const LOCALITY_MULTIPLIERS = {
  indiranagar: 1.32, koramangala: 1.28, hsr: 1.18, 'hsr layout': 1.18, whitefield: 1.08,
  bellandur: 1.12, jayanagar: 1.16, 'jp nagar': 1.06, marathahalli: 0.98, btm: 0.96,
  'btm layout': 0.96, 'electronic city': 0.85, yelahanka: 0.88, hebbal: 1.05, malleswaram: 1.15,
};

const round500 = (n) => Math.round(n / 500) * 500;

function fallbackPredict(req) {
  const locMult = LOCALITY_MULTIPLIERS[(req.locality || '').trim().toLowerCase()] ?? 1.0;
  const ptype = (req.property_type || 'apartment').toLowerCase();
  const furnishing = req.furnishing || 'semi_furnished';
  let base;
  if (ptype === 'hostel' || ptype === 'pg') {
    const sharingBase = { single: 14500, double: 9800, triple: 7200, dorm: 5200, entire: 15000 };
    base = (sharingBase[(req.sharing_type || 'double').toLowerCase()] ?? 9500) * locMult;
    if (req.meals_included) base += 2400;
    if (furnishing === 'furnished') base += 900;
  } else if (ptype === 'lease') {
    base = ((req.area_sqft || 1000) * 42 + (req.bhk || 2) * 3500) * locMult;
    if (furnishing === 'furnished') base *= 1.18;
    else if (furnishing === 'semi_furnished') base *= 1.08;
  } else {
    const typeMult = { villa: 1.35, house: 1.12, apartment: 1.05, studio: 0.95 };
    base = ((req.area_sqft || 1000) * 24 + (req.bhk || 2) * 4200) * (typeMult[ptype] ?? 1.0) * locMult;
    if (furnishing === 'furnished') base *= 1.18;
    else if (furnishing === 'semi_furnished') base *= 1.08;
    base += Math.min(3500, (req.amenities || []).length * 450);
    base *= Math.max(0.84, 1.0 - (req.age_years || 0) * 0.012);
  }
  const predicted = Math.max(3500, round500(base));
  const low = round500(predicted * 0.88);
  const high = round500(predicted * 1.12);
  let label = 'fair';
  if (req.asking_rent && req.asking_rent < low) label = 'below_market';
  else if (req.asking_rent && req.asking_rent > high) label = 'above_market';
  return { predicted_rent: predicted, range: [low, high], label, model_version: 'fallback-estimator-v1' };
}

async function callAi(path, body, timeoutMs = 1500) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(`${config.aiServiceUrl}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', 'X-API-Key': config.aiServiceApiKey },
      body: body ? JSON.stringify(body) : undefined,
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error(`AI service ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(t);
  }
}

export function propertyToRentRequest(p) {
  return {
    property_type: p.property_type,
    listing_mode: p.property_type === 'lease' ? 'lease' : 'rent',
    locality: p.locality || '',
    city: p.city || 'Bengaluru',
    bhk: Number(p.bhk) || 1,
    area_sqft: Number(p.area_sqft) || 600,
    furnishing: p.furnishing || 'semi_furnished',
    amenities: Array.isArray(p.amenities) ? p.amenities : [],
    sharing_type: p.sharing_type || 'entire',
    meals_included: Boolean(p.meals_included),
    asking_rent: Number(p.rent) || 0,
  };
}

export async function predictRent(reqBody) {
  try {
    const r = await callAi('/ai/v1/rent/predict', reqBody);
    return { ...r, source: 'ai-service' };
  } catch {
    return { ...fallbackPredict(reqBody), source: 'fallback' };
  }
}

function tokenize(text) {
  return new Set((text || '').toLowerCase().replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter((t) => t.length > 1));
}
function jaccard(a, b) {
  const sa = tokenize(a), sb = tokenize(b);
  if (!sa.size || !sb.size) return 0;
  let inter = 0;
  for (const t of sa) if (sb.has(t)) inter++;
  return inter / (sa.size + sb.size - inter);
}

function fallbackDuplicates(req) {
  const matches = [];
  for (const c of req.candidates) {
    if (c.property_id === req.property_id) continue;
    const textSim = +(0.55 * jaccard(req.title, c.title) + 0.45 * jaccard(req.description, c.description)).toFixed(3);
    const phone = req.owner_phone && c.owner_phone && req.owner_phone === c.owner_phone ? 1 : 0;
    const addr = +Math.max(jaccard(req.address, c.address), 0.85 * phone).toFixed(3);
    const score = +(0.5 * textSim + 0.35 * addr + 0.15 * phone).toFixed(3);
    if (score >= 0.42) matches.push({ property_id: c.property_id, title: c.title, text_sim: textSim, address_match: addr, score });
  }
  matches.sort((a, b) => b.score - a.score);
  const top = matches[0]?.score ?? 0;
  return {
    status: top >= 0.82 ? 'confirmed_duplicate' : top >= 0.52 ? 'possible_duplicate' : 'clear',
    score: top,
    matches: matches.slice(0, 5),
    model_version: 'fallback-dup-v1',
  };
}

export async function checkDuplicates(reqBody) {
  try {
    const r = await callAi('/ai/v1/duplicates/check', reqBody, 2500);
    return { ...r, source: 'ai-service' };
  } catch {
    return { ...fallbackDuplicates(reqBody), source: 'fallback' };
  }
}

export async function aiHealth() {
  try {
    const r = await callAi('/ai/v1/health', null, 1000);
    return { online: true, ...r };
  } catch {
    return { online: false };
  }
}
