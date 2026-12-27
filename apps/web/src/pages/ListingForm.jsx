import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBox, Photo, Spinner } from '../components/ui.jsx';
import { LOCALITY_COORDS, TYPE_LABELS, money } from '../format.js';

const AMENITIES = ['Lift', 'Power backup', 'Covered parking', 'Security', 'Gym', 'Swimming pool', 'Wi-Fi', 'Laundry', 'Housekeeping', 'CCTV', 'Hot water', 'Water purifier', 'Garden', 'Terrace', 'Clubhouse', 'Pets allowed'];

const EMPTY = {
  title: '', property_type: 'apartment', locality: '', address: '', city: 'Bengaluru', lat: '', lng: '',
  rent: '', deposit: '', bhk: 2, area_sqft: '', furnishing: 'semi_furnished', amenities: [], photos: '', video_url: '', description: '',
  sharing_type: 'double', gender_pref: 'any', meals_included: false, open_beds: '', curfew: '',
  lease_type: 'residential', lease_duration_months: '', lock_in_months: '', lump_sum: '',
};

export default function ListingForm() {
  const { id } = useParams();
  const nav = useNavigate();
  const [f, setF] = useState(id ? null : EMPTY);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [estimate, setEstimate] = useState(null);
  const [dup, setDup] = useState(null);

  useEffect(() => {
    if (!id) return;
    api(`/properties/${id}`).then((p) => {
      const out = { ...EMPTY };
      for (const k of Object.keys(EMPTY)) if (p[k] !== null && p[k] !== undefined) out[k] = p[k];
      out.photos = p.photos.join('\n');
      setF(out);
    }).catch(setError);
  }, [id]);

  if (!f) return <div className="container page">{error ? <ErrorBox error={error} /> : <Spinner />}</div>;

  const set = (k) => (e) => setF({ ...f, [k]: e.target.type === 'checkbox' ? e.target.checked : e.target.value });
  const toggleAmenity = (a) => setF({ ...f, amenities: f.amenities.includes(a) ? f.amenities.filter((x) => x !== a) : [...f.amenities, a] });
  const shared = f.property_type === 'pg' || f.property_type === 'hostel';
  const lease = f.property_type === 'lease';
  const photoList = f.photos.split(/\s*\n\s*|,\s*/).filter((s) => /^https?:\/\//i.test(s));

  const fillCoords = () => {
    const c = LOCALITY_COORDS[f.locality.trim().toLowerCase()];
    if (c && !f.lat && !f.lng) setF((cur) => ({ ...cur, lat: c[0], lng: c[1] }));
  };
  const useMyLocation = () => {
    navigator.geolocation?.getCurrentPosition(
      (pos) => setF((cur) => ({ ...cur, lat: pos.coords.latitude.toFixed(5), lng: pos.coords.longitude.toFixed(5) })),
      () => setError(new Error('Could not read your location. Enter the coordinates manually.')),
    );
  };

  const payload = () => ({ ...f, photos: photoList, amenities: f.amenities });

  const checkRent = async () => {
    try { setEstimate(await api('/properties/estimate', { method: 'POST', body: payload() })); } catch (e) { setError(e); }
  };

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const fd = new FormData();
      const body = payload();
      Object.entries(body).forEach(([k, v]) => {
        if (v === undefined || v === null) return;
        if (Array.isArray(v)) fd.append(k, JSON.stringify(v));
        else fd.append(k, String(v));
      });
      fd.set('submit_for_verification', 'true');
      const docInput = document.getElementById('property-docs');
      if (docInput?.files) Array.from(docInput.files).forEach((file) => fd.append('documents', file));

      if (id) {
        await api(`/properties/${id}`, { method: 'PATCH', formData: fd });
        nav(`/property/${id}`);
      } else {
        const res = await api('/properties', { method: 'POST', formData: fd });
        if (res.duplicate_check?.status && res.duplicate_check.status !== 'clear') {
          setDup({ ...res.duplicate_check, newId: res.property.id });
        } else {
          nav(`/property/${res.property.id}`);
        }
      }
    } catch (err) {
      setError(err);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setBusy(false);
    }
  };

  if (dup) {
    return (
      <div className="container page narrow">
        <div className="card">
          <h1>Listing published</h1>
          <div className="alert alert-warn">
            Our duplicate check found {dup.matches.length} similar listing{dup.matches.length > 1 ? 's' : ''} in this locality
            ({dup.status === 'confirmed_duplicate' ? 'very likely a duplicate' : 'possible duplicate'}). If you've listed this property before, please delete the older copy — duplicates lower trust.
          </div>
          <ul>
            {dup.matches.map((m) => <li key={m.property_id}><Link to={`/property/${m.property_id}`}>{m.title}</Link> <span className="muted small">— {Math.round(m.score * 100)}% similar</span></li>)}
          </ul>
          <Link className="btn btn-primary" to={`/property/${dup.newId}`}>View my new listing</Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container page narrow">
      <Link to="/owner" className="small back">← My listings</Link>
      <h1>{id ? 'Edit listing' : 'Add a listing'}</h1>
      <ErrorBox error={error} />
      <form className="form card listing-form" onSubmit={submit}>
        <fieldset>
          <legend>Basics</legend>
          <label>Property type
            <select value={f.property_type} onChange={set('property_type')}>
              {Object.entries(TYPE_LABELS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <label>Title<input value={f.title} onChange={set('title')} required maxLength={140} placeholder="e.g. Sunny 2BHK near Indiranagar metro" /></label>
          <label>Description<textarea rows={4} value={f.description} onChange={set('description')} placeholder="What makes it a good place to live? Nearby transport, rules, who it suits…" />
            <span className="hint">80+ characters improves your Trust Score.</span></label>
        </fieldset>

        <fieldset>
          <legend>Location</legend>
          <div className="two">
            <label>Locality<input value={f.locality} onChange={set('locality')} onBlur={fillCoords} required placeholder="e.g. Koramangala" /></label>
            <label>City<input value={f.city} onChange={set('city')} /></label>
          </div>
          <label>Full address<input value={f.address} onChange={set('address')} placeholder="Street, block, landmark, PIN" /></label>
          <div className="two">
            <label>Latitude<input type="number" step="any" value={f.lat} onChange={set('lat')} placeholder="12.97" /></label>
            <label>Longitude<input type="number" step="any" value={f.lng} onChange={set('lng')} placeholder="77.64" /></label>
          </div>
          <div className="row gap-sm wrap">
            <button type="button" className="btn btn-outline btn-sm" onClick={useMyLocation}>Use my current location</button>
            <span className="hint">Or right-click the spot in Google Maps and copy the coordinates.</span>
          </div>
        </fieldset>

        <fieldset>
          <legend>{lease ? 'Lease terms' : 'Price'}</legend>
          {lease && (
            <div className="two">
              <label>Lease type
                <select value={f.lease_type} onChange={set('lease_type')}><option value="residential">Residential</option><option value="commercial">Commercial</option></select>
              </label>
              <label><span>Lump-sum amount (₹) <span className="muted">(optional)</span></span><input type="number" min="0" value={f.lump_sum} onChange={set('lump_sum')} /></label>
              <label>Duration (months)<input type="number" min="1" value={f.lease_duration_months} onChange={set('lease_duration_months')} /></label>
              <label>Lock-in (months)<input type="number" min="0" value={f.lock_in_months} onChange={set('lock_in_months')} /></label>
            </div>
          )}
          <div className="two">
            <label>{shared ? 'Rent per bed / month (₹)' : 'Monthly rent (₹)'}<input type="number" min="0" value={f.rent} onChange={set('rent')} required={!(lease && f.lump_sum)} /></label>
            <label>Security deposit (₹)<input type="number" min="0" value={f.deposit} onChange={set('deposit')} /></label>
          </div>
          <div className="row gap-sm wrap">
            <button type="button" className="btn btn-outline btn-sm" onClick={checkRent}>Check fair rent</button>
            {estimate && (
              <span className="small">
                Fair range <b>{money(estimate.range[0])} – {money(estimate.range[1])}</b>
                {f.rent ? <> · your rent is <b className={estimate.label === 'above_market' ? 'danger-text' : 'ok-text'}>{estimate.label.replace('_', ' ')}</b></> : null}
              </span>
            )}
          </div>
        </fieldset>

        <fieldset>
          <legend>Details</legend>
          <div className="two">
            {!shared && <label>Bedrooms (BHK)<input type="number" min="0" max="10" value={f.bhk} onChange={set('bhk')} /></label>}
            <label>Area (sq ft)<input type="number" min="0" value={f.area_sqft} onChange={set('area_sqft')} /></label>
            <label>Furnishing
              <select value={f.furnishing} onChange={set('furnishing')}><option value="furnished">Furnished</option><option value="semi_furnished">Semi-furnished</option><option value="unfurnished">Unfurnished</option></select>
            </label>
          </div>
          {shared && (
            <div className="two">
              <label>Room type
                <select value={f.sharing_type} onChange={set('sharing_type')}><option value="single">Single</option><option value="double">Twin sharing</option><option value="triple">Triple sharing</option><option value="dorm">Dormitory</option></select>
              </label>
              <label>For
                <select value={f.gender_pref} onChange={set('gender_pref')}><option value="any">Anyone</option><option value="female">Women only</option><option value="male">Men only</option></select>
              </label>
              <label>Beds available<input type="number" min="0" value={f.open_beds} onChange={set('open_beds')} /></label>
              <label>Curfew<input value={f.curfew} onChange={set('curfew')} placeholder="e.g. 10:30 PM or None" /></label>
              <label className="check"><input type="checkbox" checked={f.meals_included} onChange={set('meals_included')} /> Meals included</label>
            </div>
          )}
          <div>
            <span className="label-text">Amenities</span>
            <div className="amenity-grid">
              {AMENITIES.map((a) => (
                <label key={a} className={`chip-check ${f.amenities.includes(a) ? 'on' : ''}`}>
                  <input type="checkbox" checked={f.amenities.includes(a)} onChange={() => toggleAmenity(a)} />{a}
                </label>
              ))}
            </div>
          </div>
        </fieldset>

        <fieldset>
          <legend>Photos & video tour</legend>
          <label>Photo links (one per line)
            <textarea rows={4} value={f.photos} onChange={set('photos')} placeholder={'https://…/living-room.jpg\nhttps://…/bedroom.jpg'} />
            <span className="hint">Paste links to photos (for example from Google Photos shared links or any image host). 3+ photos improve your Trust Score.</span>
          </label>
          {photoList.length > 0 && <div className="photo-preview">{photoList.map((src) => <Photo key={src} src={src} alt="" />)}</div>}
          <label><span>Video tour link <span className="muted">(YouTube or any video link, optional)</span></span><input value={f.video_url} onChange={set('video_url')} placeholder="https://youtube.com/watch?v=…" /></label>
        </fieldset>

        <fieldset>
          <legend>Ownership / authorization documents (private)</legend>
          <p className="small muted">Upload ownership proof or legally valid rental authorization for this property. Files are stored privately and reviewed only by admins. Do not upload real Aadhaar/PAN numbers in demo mode.</p>
          <label>Documents (PDF/JPG/PNG/WEBP)<input id="property-docs" type="file" multiple accept=".pdf,image/jpeg,image/png,image/webp" /></label>
          <p className="small muted">On submit, the listing goes to <b>PENDING_VERIFICATION</b> and becomes public only after admin approval.</p>
        </fieldset>

        <div className="row gap-sm">
          <button className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : id ? 'Save & resubmit' : 'Submit for verification'}</button>
          <Link to="/owner" className="btn btn-ghost">Cancel</Link>
        </div>
      </form>
    </div>
  );
}
