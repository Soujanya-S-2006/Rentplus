export const TYPE_LABELS = {
  house: 'House',
  apartment: 'Apartment',
  villa: 'Villa',
  studio: 'Studio',
  hostel: 'Hostel',
  pg: 'PG / Co-Living',
  lease: 'Lease',
};

export const FURNISHING_LABELS = {
  furnished: 'Furnished',
  semi_furnished: 'Semi-furnished',
  unfurnished: 'Unfurnished',
};

export const SHARING_LABELS = { single: 'Single room', double: 'Twin sharing', triple: 'Triple sharing', dorm: 'Dormitory', entire: 'Entire unit' };
export const GENDER_LABELS = { male: 'Men only', female: 'Women only', any: 'Anyone' };

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });
export const money = (n) => inr.format(Number(n) || 0);

export function priceLine(p) {
  if (p.property_type === 'lease' && p.lump_sum) return { amount: money(p.lump_sum), unit: 'lump sum' };
  if (p.property_type === 'pg' || p.property_type === 'hostel') return { amount: money(p.rent), unit: '/bed/month' };
  return { amount: money(p.rent), unit: '/month' };
}

export function toDate(s) {
  if (!s) return null;
  return new Date(s.includes('T') ? s : s.replace(' ', 'T') + 'Z');
}

export function timeAgo(s) {
  const d = toDate(s);
  if (!d) return '';
  const sec = Math.round((Date.now() - d.getTime()) / 1000);
  if (sec < 60) return 'just now';
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 24) return `${h} h ago`;
  const days = Math.round(h / 24);
  if (days < 30) return `${days} day${days === 1 ? '' : 's'} ago`;
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
}

export function dateTime(s) {
  const d = toDate(s);
  return d ? d.toLocaleString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) : '';
}

export function mapsLink(p) {
  if (p.lat != null && p.lng != null) return `https://www.google.com/maps/search/?api=1&query=${p.lat},${p.lng}`;
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.address || ''} ${p.locality}, ${p.city}`)}`;
}

export function directionsLink(p) {
  const dest = p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : encodeURIComponent(`${p.address || ''} ${p.locality}, ${p.city}`);
  return `https://www.google.com/maps/dir/?api=1&destination=${dest}`;
}

export const mapsApiKey = () => (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.VITE_GOOGLE_MAPS_API_KEY) || '';

export function mapEmbed(p) {
  const key = mapsApiKey();
  const q = p.lat != null && p.lng != null ? `${p.lat},${p.lng}` : `${p.address || ''} ${p.locality}, ${p.city}`;
  if (key) return `https://www.google.com/maps/embed/v1/place?key=${key}&q=${encodeURIComponent(q)}&zoom=15`;
  return `https://maps.google.com/maps?q=${encodeURIComponent(q)}&z=15&output=embed`;
}

// Google Maps links for each rental category supported by RentPlus.
export const MAP_CATEGORIES = [
  { label: 'Houses & Villas', type: 'house,villa', query: 'Independent houses and villas for rent Bengaluru' },
  { label: 'Apartments', type: 'apartment,studio', query: 'Apartments for rent Bengaluru' },
  { label: 'PG / Co-Living', type: 'pg', query: 'PG and co-living accommodation Bengaluru' },
  { label: 'Hostels', type: 'hostel', query: 'Hostels in Bengaluru' },
  { label: 'Lease', type: 'lease', query: 'Properties on lease Bengaluru' },
];

export function googleMapsSearchUrl(query) {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(query)}`;
}

// With a VITE_GOOGLE_MAPS_API_KEY, renders every visible listing as a pin on one
// Google map. Without a key, renders the selected listing's standard Google Maps embed.
export function mapEmbedForListings(items, selected = null) {
  const pin = selected || items[0];
  if (!pin) return null;
  const key = mapsApiKey();
  if (key) {
    const markers = items
      .filter((p) => p.lat != null && p.lng != null)
      .map((p) => `markers=color:0x0d9488%7Clabel:R%7C${p.lat},${p.lng}`)
      .join('&');
    const center = `${pin.lat ?? 12.9716},${pin.lng ?? 77.5946}`;
    return `https://www.google.com/maps/embed/v1/map?key=${encodeURIComponent(key)}&center=${center}&zoom=12${markers ? '&' + markers : ''}`;
  }
  return mapEmbed(pin);
}

export function youtubeEmbed(url) {
  if (!url) return null;
  const m = /(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([\w-]{11})/.exec(url);
  return m ? `https://www.youtube.com/embed/${m[1]}` : null;
}

// Approximate centres of common Bengaluru localities, used to pre-fill the map pin.
export const LOCALITY_COORDS = {
  indiranagar: [12.9784, 77.6408], koramangala: [12.9352, 77.6245], 'hsr layout': [12.9116, 77.6474], hsr: [12.9116, 77.6474],
  whitefield: [12.9698, 77.75], bellandur: [12.9304, 77.6784], jayanagar: [12.925, 77.5938], 'jp nagar': [12.9063, 77.5857],
  marathahalli: [12.9569, 77.7011], 'btm layout': [12.9166, 77.6101], btm: [12.9166, 77.6101], 'electronic city': [12.8452, 77.6602],
  yelahanka: [13.1007, 77.5963], hebbal: [13.0358, 77.597], malleswaram: [13.0031, 77.5643],
};
