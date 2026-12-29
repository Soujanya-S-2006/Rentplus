import bcrypt from 'bcryptjs';
import { db } from './db.js';
import { newId } from './utils.js';
import { encryptTotpSecret, generateTotpSecret } from './services/totp.js';
import { generateRecoveryCodes } from './services/adminSecurity.js';
import { config } from './config.js';

// Bundled real home photographs (apps/web/public/demo/real), middle-class homes
// for every category: houses, villas, apartments, studios, PGs, hostels,
// co-living and lease. Served locally so galleries work offline on localhost.
const DEMO_CATEGORY = {
  house: 'house', villa: 'villa', apartment: 'apartment', studio: 'studio',
  pg: 'pg', hostel: 'hostel', lease: 'lease',
};
const photoSet = (p, n = 4) => {
  const cat = /co-?living/i.test(p.title || p.description || '') ? 'coliving' : (DEMO_CATEGORY[p.property_type] || 'house');
  return Array.from({ length: n }, (_, i) => `/demo/real/${cat}-${i + 1}.jpg`);
};
const daysAgo = (d) => new Date(Date.now() - d * 864e5).toISOString().replace('T', ' ').slice(0, 19);

const base = { deposit: 0, bhk: 1, area_sqft: 0, furnishing: 'semi_furnished', amenities: [], video_url: null, sharing_type: null, gender_pref: null, meals_included: 0, open_beds: null, curfew: null, lease_type: null, lease_duration_months: null, lock_in_months: null, lump_sum: null };

// Approved demo listings cover every RentPlus category (houses, villas, apartments,
// studios, PGs, co-living, hostels and lease) with Google Maps coordinates and
// bundled local demo pictures. Suresh's pending listings stay hidden to demonstrate
// the admin verification workflow.
export const DEMO_PROPERTIES = [
  { key: 'indira-2bhk', owner: 'rajesh', title: 'Sunny 2BHK Apartment near 100 Feet Road', property_type: 'apartment', locality: 'Indiranagar', address: '12th Main, HAL 2nd Stage, Indiranagar, Bengaluru 560038', lat: 12.9784, lng: 77.6408, rent: 42000, deposit: 200000, bhk: 2, area_sqft: 1150, furnishing: 'semi_furnished', amenities: ['Lift', 'Power backup', 'Covered parking', 'Gym', 'Security'], confirmed: 1, description: 'Bright east-facing 2BHK on the 3rd floor, a 5-minute walk to the Indiranagar metro station. Modular kitchen, two balconies, wardrobes in both bedrooms. Owner lives in the same building and maintenance is included in rent.', video_url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
  { key: 'kora-villa', owner: 'priya', title: '3BHK Independent Villa with Garden', property_type: 'villa', locality: 'Koramangala', address: '4th Block, Koramangala, Bengaluru 560034', lat: 12.9352, lng: 77.6245, rent: 95000, deposit: 500000, bhk: 3, area_sqft: 2400, furnishing: 'furnished', amenities: ['Garden', 'Power backup', 'Covered parking', 'Servant room', 'Security', 'Water purifier'], confirmed: 2, description: 'Fully furnished independent villa with a private garden and terrace. Three bedrooms with attached bathrooms, a study and a large living area. Quiet lane, close to Forum Mall and many restaurants.' },
  { key: 'hsr-studio', owner: 'rajesh', title: 'Compact Furnished Studio in HSR Sector 2', property_type: 'studio', locality: 'HSR Layout', address: '27th Main, Sector 2, HSR Layout, Bengaluru 560102', lat: 12.9116, lng: 77.6474, rent: 18000, deposit: 60000, bhk: 1, area_sqft: 420, furnishing: 'furnished', amenities: ['Wi-Fi', 'Lift', 'Power backup'], confirmed: 3, description: 'Ideal for a working professional. Bed, sofa, study table, fridge, washing machine and microwave included. Close to the HSR BDA complex and the Outer Ring Road tech parks.' },
  { key: 'white-house', owner: 'priya', title: 'Independent 3BHK House near ITPL', property_type: 'house', locality: 'Whitefield', address: 'Hope Farm Junction, Whitefield, Bengaluru 560066', lat: 12.9698, lng: 77.75, rent: 38000, deposit: 150000, bhk: 3, area_sqft: 1600, furnishing: 'semi_furnished', amenities: ['Covered parking', 'Power backup', 'Terrace'], confirmed: 5, description: 'Ground plus one independent house with a private terrace and two car parks. Ten minutes from ITPL and the Whitefield metro station. Families preferred, pets allowed.' },
  { key: 'jaya-pg', owner: 'rajesh', title: 'Ladies PG with Home Food - Jayanagar 4th Block', property_type: 'pg', locality: 'Jayanagar', address: '11th Main, 4th Block, Jayanagar, Bengaluru 560011', lat: 12.925, lng: 77.5938, rent: 12500, deposit: 25000, sharing_type: 'double', gender_pref: 'female', meals_included: 1, open_beds: 4, curfew: '10:30 PM', furnishing: 'furnished', amenities: ['Wi-Fi', 'Laundry', 'Housekeeping', 'CCTV', 'Hot water'], confirmed: 1, description: 'Safe and clean ladies PG with three home-cooked meals a day, weekly housekeeping and laundry. Twin-sharing rooms with attached bathrooms. Walking distance from Jayanagar 4th Block shopping complex.' },
  { key: 'btm-hostel', owner: 'suresh', title: 'Budget Co-Living Hostel near Silk Board', property_type: 'hostel', locality: 'BTM Layout', address: '16th Main, BTM 2nd Stage, Bengaluru 560076', lat: 12.9166, lng: 77.6101, rent: 7500, deposit: 10000, sharing_type: 'triple', gender_pref: 'any', meals_included: 1, open_beds: 9, curfew: 'None', furnishing: 'furnished', amenities: ['Wi-Fi', 'Common kitchen', 'Laundry', 'Gaming room'], confirmed: 12, description: 'Affordable co-living for students and freshers. Triple-sharing rooms, two meals a day, high-speed Wi-Fi and a common lounge.' },
  { key: 'ecity-lease', owner: 'suresh', title: 'Commercial Office Floor on Lease - Electronic City', property_type: 'lease', locality: 'Electronic City', address: 'Phase 1, Electronic City, Bengaluru 560100', lat: 12.8452, lng: 77.6602, rent: 85000, deposit: 600000, bhk: 0, area_sqft: 2200, lease_type: 'commercial', lease_duration_months: 36, lock_in_months: 12, lump_sum: 0, furnishing: 'semi_furnished', amenities: ['Power backup', 'Lift', 'Covered parking', 'Fire safety'], confirmed: 4, description: 'Warm-shell office floor suitable for 30-35 seats. Close to Infosys and Wipro campuses, on the main road with good bus connectivity. Three-year lease with a one-year lock-in.' },
  { key: 'malle-lease', owner: 'priya', title: '2BHK Residential Lease (Bhogya) - Malleswaram', property_type: 'lease', locality: 'Malleswaram', address: '8th Cross, Malleswaram, Bengaluru 560003', lat: 13.0031, lng: 77.5643, rent: 0, deposit: 1500000, bhk: 2, area_sqft: 1050, lease_type: 'residential', lease_duration_months: 24, lock_in_months: 11, lump_sum: 1500000, furnishing: 'unfurnished', amenities: ['Covered parking', 'Borewell'], confirmed: 2, description: 'Traditional lump-sum residential lease: pay once, live rent-free for two years, and get the full amount back at the end. Quiet old-Bengaluru street close to Sampige Road.' },
  { key: 'hebbal-2bhk', owner: 'rajesh', title: 'Lake-View 2BHK in Gated Society, Hebbal', property_type: 'apartment', locality: 'Hebbal', address: 'Hebbal Kempapura, Bengaluru 560024', lat: 13.0358, lng: 77.597, rent: 36000, deposit: 180000, bhk: 2, area_sqft: 1250, furnishing: 'semi_furnished', amenities: ['Swimming pool', 'Gym', 'Clubhouse', 'Lift', 'Security', 'Power backup'], confirmed: 9, description: 'Spacious 2BHK with a lake view in a gated community with a pool and clubhouse. 20 minutes to Manyata Tech Park, close to the airport road.' },
  { key: 'mara-pg', owner: 'priya', title: 'Mens PG Single Rooms - Marathahalli', property_type: 'pg', locality: 'Marathahalli', address: 'Outer Ring Road, Marathahalli, Bengaluru 560037', lat: 12.9569, lng: 77.7011, rent: 14000, deposit: 20000, sharing_type: 'single', gender_pref: 'male', meals_included: 0, open_beds: 2, curfew: '11:00 PM', furnishing: 'furnished', amenities: ['Wi-Fi', 'Housekeeping', 'Hot water', 'Power backup'], confirmed: 0, description: 'Private single rooms with attached bath for working men. Walk to the ORR tech parks; many food options nearby.' },
  { key: 'kora-hostel', owner: 'rajesh', title: 'Verified Student Hostel near Forum Mall - Koramangala', property_type: 'hostel', locality: 'Koramangala', address: '5th Block, Koramangala, Bengaluru 560095', lat: 12.9358, lng: 77.6156, rent: 8500, deposit: 15000, sharing_type: 'triple', gender_pref: 'any', meals_included: 1, open_beds: 12, curfew: '10:00 PM', furnishing: 'furnished', amenities: ['Wi-Fi', 'Laundry', 'Common kitchen', 'CCTV', 'Housekeeping'], confirmed: 2, description: 'Clean, verified hostel for students and young professionals near Forum Mall. Three meals a day, high-speed Wi-Fi, study lounge and weekly housekeeping.' },
  { key: 'bellandur-coliving', owner: 'priya', title: 'Co-Living Private Rooms with Community Lounge - Bellandur', property_type: 'pg', locality: 'Bellandur', address: 'Outer Ring Road, Bellandur, Bengaluru 560103', lat: 12.9304, lng: 77.6784, rent: 16500, deposit: 30000, sharing_type: 'double', gender_pref: 'any', meals_included: 0, open_beds: 6, curfew: 'None', furnishing: 'furnished', amenities: ['Wi-Fi', 'Housekeeping', 'Laundry', 'Gym', 'Community lounge', 'Power backup'], confirmed: 1, description: 'Modern co-living with private rooms, a shared workspace and community lounge near ORR tech parks. Flexible move-in, all utilities included.' },
];

export function seedDatabase() {
  const hash = (p) => bcrypt.hashSync(p, 10);
  const users = {
    ananya: { id: newId(), name: 'Ananya Sharma', email: 'ananya@tenant.local', phone: '+91 90000 11111', pw: 'Tenant@123', role: 'tenant', kyc: 'none' },
    rajesh: { id: newId(), name: 'Rajesh Kumar', email: 'rajesh@owner.local', phone: '+91 90000 22222', pw: 'Owner@123', role: 'owner', kyc: 'verified' },
    priya: { id: newId(), name: 'Priya Nair', email: 'priya@owner.local', phone: '+91 90000 33333', pw: 'Owner@123', role: 'owner', kyc: 'verified' },
    suresh: { id: newId(), name: 'Suresh Reddy', email: 'suresh@owner.local', phone: '+91 90000 44444', pw: 'Owner@123', role: 'owner', kyc: 'pending' },
    admin: { id: newId(), name: 'RentPlus Admin', email: 'admin@rentplus.local', phone: '+91 90000 00000', pw: 'ubdtcse135', role: 'admin', kyc: 'verified' },
  };
  const insUser = db.prepare(`INSERT INTO users (id, name, email, phone, password_hash, role, status, kyc_status, email_verified_at, phone_verified_at, password_changed_at, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, 'active', ?, datetime('now'), datetime('now'), datetime('now'), datetime('now'), datetime('now'))`);
  for (const u of Object.values(users)) insUser.run(u.id, u.name, u.email, u.phone, hash(u.pw), u.role, u.kyc);

  // Seed owner_kyc records for demo
  const insKyc = db.prepare(`INSERT INTO owner_kyc (id,user_id,full_legal_name,contact_email,contact_phone,address,identity_doc_type,address_doc_type,ownership_doc_type,consent,consent_at,status,rejection_reason,submitted_at,reviewed_by,reviewed_at,created_at,updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,datetime('now'),?,?,?,?,?,datetime('now'),datetime('now'))`);
  const adminId = users.admin.id;
  insKyc.run(newId(), users.rajesh.id, 'Rajesh Kumar', users.rajesh.email, users.rajesh.phone, 'Indiranagar, Bengaluru', 'Driving Licence (masked)', 'Utility Bill (masked)', 'Property Tax Receipt (masked)', 1, 'VERIFIED', null, daysAgo(20), adminId, daysAgo(19));
  insKyc.run(newId(), users.priya.id, 'Priya Nair', users.priya.email, users.priya.phone, 'Koramangala, Bengaluru', 'Passport (masked)', 'Bank Statement (masked)', 'Sale Deed (masked)', 1, 'VERIFIED', null, daysAgo(18), adminId, daysAgo(17));
  insKyc.run(newId(), users.suresh.id, 'Suresh Reddy', users.suresh.email, users.suresh.phone, 'BTM Layout, Bengaluru', 'Voter ID (masked)', 'Utility Bill (masked)', 'Rental Authorization (masked)', 1, 'PENDING', null, daysAgo(2), null, null);

  const props = DEMO_PROPERTIES;

  const insProp = db.prepare(`INSERT INTO properties
    (id, owner_id, title, description, property_type, city, locality, address, lat, lng, rent, deposit, bhk, area_sqft, furnishing,
     amenities, photos, video_url, sharing_type, gender_pref, meals_included, open_beds, curfew, lease_type, lease_duration_months,
     lock_in_months, lump_sum, status, availability_confirmed_at, verification_status, verification_submitted_at, verification_reviewed_at, verification_reviewed_by, created_at, updated_at)
    VALUES (@id, @owner_id, @title, @description, @property_type, 'Bengaluru', @locality, @address, @lat, @lng, @rent, @deposit, @bhk,
     @area_sqft, @furnishing, @amenities, @photos, @video_url, @sharing_type, @gender_pref, @meals_included, @open_beds, @curfew,
     @lease_type, @lease_duration_months, @lock_in_months, @lump_sum, 'active', @confirmed_at, @verification_status, @verification_submitted_at, @verification_reviewed_at, @verification_reviewed_by, @created_at, @created_at)`);

  const ids = {};
  props.forEach((p, i) => {
    const id = newId();
    ids[p.key] = id;
    const row = { ...base, ...p };
    // Suresh (pending KYC) listings are seeded as PENDING_VERIFICATION to demonstrate workflow; others APPROVED.
    const isVerifiedOwner = p.owner !== 'suresh';
    insProp.run({
      ...row, id, owner_id: users[p.owner].id,
      amenities: JSON.stringify(row.amenities), photos: JSON.stringify(photoSet(p, p.key === 'mara-pg' ? 1 : 4)),
      confirmed_at: daysAgo(p.confirmed), created_at: daysAgo(30 - i),
      verification_status: isVerifiedOwner ? 'APPROVED' : 'PENDING_VERIFICATION',
      verification_submitted_at: daysAgo(10 - i),
      verification_reviewed_at: isVerifiedOwner ? daysAgo(9 - i) : null,
      verification_reviewed_by: isVerifiedOwner ? adminId : null,
    });
  });

  const insReview = db.prepare('INSERT INTO reviews (id, property_id, user_id, rating, text, owner_reply, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  insReview.run(newId(), ids['indira-2bhk'], users.ananya.id, 5, 'Visited last weekend. Exactly as shown in the photos, and the owner was very transparent about maintenance and deposit.', 'Thank you Ananya! Happy to help anytime.', daysAgo(3));
  insReview.run(newId(), ids['jaya-pg'], users.ananya.id, 4, 'Food is genuinely homely and rooms are clean. Wi-Fi drops occasionally in the evening.', null, daysAgo(6));
  insReview.run(newId(), ids['kora-villa'], users.ananya.id, 5, 'Beautiful garden and very responsive owner.', null, daysAgo(8));

  const insComment = db.prepare('INSERT INTO comments (id, property_id, user_id, parent_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  const c1 = newId();
  insComment.run(c1, ids['indira-2bhk'], users.ananya.id, null, 'Is the flat pet-friendly? I have a small indoor cat.', daysAgo(2));
  insComment.run(newId(), ids['indira-2bhk'], users.rajesh.id, c1, 'Yes, indoor pets are fine. No extra deposit needed.', daysAgo(2));

  const conv = newId();
  db.prepare('INSERT INTO conversations (id, property_id, tenant_id, owner_id, created_at) VALUES (?, ?, ?, ?, ?)').run(conv, ids['indira-2bhk'], users.ananya.id, users.rajesh.id, daysAgo(1));
  const insMsg = db.prepare('INSERT INTO messages (id, conversation_id, sender_id, text, read_at, created_at) VALUES (?, ?, ?, ?, ?, ?)');
  insMsg.run(newId(), conv, users.ananya.id, 'Hi Rajesh, is the 2BHK still available from next month?', daysAgo(1), daysAgo(1));
  insMsg.run(newId(), conv, users.rajesh.id, 'Hi Ananya, yes it is. Would you like to visit this Saturday?', null, daysAgo(0.9));

  db.prepare('INSERT INTO tours (id, property_id, tenant_id, mode, scheduled_at, note, status) VALUES (?, ?, ?, ?, ?, ?, ?)').run(newId(), ids['hebbal-2bhk'], users.ananya.id, 'video', new Date(Date.now() + 2 * 864e5).toISOString(), 'Please show the lake-view balcony.', 'pending');
  db.prepare('INSERT INTO reports (id, property_id, user_id, reason, details) VALUES (?, ?, ?, ?, ?)').run(newId(), ids['btm-hostel'], users.ananya.id, 'misleading', 'Photos look different from what I saw during the visit.');

  // Demo admin MFA (sandbox only). In production, create admin via create-admin script.
  if (config.demoMode) {
    const secret = config.demoAdminTotpSecret || generateTotpSecret();
    db.prepare(`INSERT INTO admin_mfa (user_id, secret_encrypted, enabled, enrolled_at, created_at, updated_at) VALUES (?, ?, 1, datetime('now'), datetime('now'), datetime('now'))`)
      .run(users.admin.id, encryptTotpSecret(secret));
    const codes = generateRecoveryCodes(users.admin.id, 8);
    // store demo codes in a notification-like security event for local dev visibility (NOT for prod)
    db.prepare(`INSERT INTO security_events (id,user_id,actor_role,event_type,severity,details_json,created_at) VALUES (?,?,?,?,?,?,datetime('now'))`)
      .run(newId(), users.admin.id, 'admin', 'admin_seed_mfa', 'info', JSON.stringify({ note:'Sandbox demo MFA seeded. Do not use in production.', demo_totp_secret: secret, demo_recovery_codes: codes }));
    console.log('[seed] Demo admin MFA secret (sandbox):', secret);
    console.log('[seed] Demo admin recovery codes (sandbox):', codes.join(', '));
  }

  return { users: Object.keys(users).length, properties: props.length };
}

// Idempotent upgrade for existing local databases: add any newly introduced demo
// listings (e.g. approved hostel / co-living samples) without touching user data.
export function ensureDemoListings() {
  const ownerEmails = {
    rajesh: 'rajesh@owner.local',
    priya: 'priya@owner.local',
    suresh: 'suresh@owner.local',
  };
  const users = {};
  for (const [key, email] of Object.entries(ownerEmails)) {
    users[key] = db.prepare('SELECT id FROM users WHERE email = ?').get(email)?.id;
  }
  const adminId = db.prepare("SELECT id FROM users WHERE email = 'admin@rentplus.local'").get()?.id;
  if (!adminId || Object.values(users).some((v) => !v)) return 0;

  const exists = db.prepare('SELECT id FROM properties WHERE title = ?');
  const insProp = db.prepare(`INSERT INTO properties
    (id, owner_id, title, description, property_type, city, locality, address, lat, lng, rent, deposit, bhk, area_sqft, furnishing,
     amenities, photos, video_url, sharing_type, gender_pref, meals_included, open_beds, curfew, lease_type, lease_duration_months,
     lock_in_months, lump_sum, status, availability_confirmed_at, verification_status, verification_submitted_at, verification_reviewed_at, verification_reviewed_by, created_at, updated_at)
    VALUES (@id, @owner_id, @title, @description, @property_type, 'Bengaluru', @locality, @address, @lat, @lng, @rent, @deposit, @bhk,
     @area_sqft, @furnishing, @amenities, @photos, @video_url, @sharing_type, @gender_pref, @meals_included, @open_beds, @curfew,
     @lease_type, @lease_duration_months, @lock_in_months, @lump_sum, 'active', @confirmed_at, @verification_status, @verification_submitted_at, @verification_reviewed_at, @verification_reviewed_by, @created_at, @created_at)`);

  let added = 0;
  DEMO_PROPERTIES.forEach((p, i) => {
    if (exists.get(p.title)) return;
    const row = { ...base, ...p };
    const isVerifiedOwner = p.owner !== 'suresh';
    insProp.run({
      ...row, id: newId(), owner_id: users[p.owner],
      amenities: JSON.stringify(row.amenities), photos: JSON.stringify(photoSet(p, p.key === 'mara-pg' ? 1 : 4)),
      confirmed_at: daysAgo(p.confirmed), created_at: daysAgo(30 - i),
      verification_status: isVerifiedOwner ? 'APPROVED' : 'PENDING_VERIFICATION',
      verification_submitted_at: daysAgo(10 - i),
      verification_reviewed_at: isVerifiedOwner ? daysAgo(9 - i) : null,
      verification_reviewed_by: isVerifiedOwner ? adminId : null,
    });
    added++;
  });
  return added;
}
