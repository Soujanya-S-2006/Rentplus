import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorBox, Photo, Spinner, Stars, VerifiedBadge } from '../components/ui.jsx';
import {
  FURNISHING_LABELS, GENDER_LABELS, SHARING_LABELS, TYPE_LABELS, directionsLink, googleMapsSearchUrl, mapEmbed, mapsLink, money,
  priceLine, timeAgo, youtubeEmbed,
} from '../format.js';

export default function PropertyPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [p, setP] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api(`/properties/${id}`).then(setP).catch(setError), [id]);
  useEffect(() => { setP(null); setError(null); load(); }, [load, user?.id]);

  if (error) return <div className="container page"><ErrorBox error={error} /><Link to="/">← Back to listings</Link></div>;
  if (!p) return <div className="container page"><Spinner /></div>;

  const isOwner = user && (user.id === p.owner_id || user.role === 'admin');
  const price = priceLine(p);
  const shared = p.property_type === 'pg' || p.property_type === 'hostel';

  return (
    <div className="container page">
      <Link to="/" className="small back">← All listings</Link>
      <Gallery photos={p.photos} title={p.title} />

      <div className="detail-layout">
        <div className="detail-main">
          <div className="row gap-sm wrap">
            <span className="badge badge-teal">{TYPE_LABELS[p.property_type]}</span>
            <span className={`badge ${p.availability.state === 'fresh' ? 'badge-green' : p.availability.state === 'grace' ? 'badge-amber' : 'badge-grey'}`}>
              {p.availability.label}
            </span>
            {p.status !== 'active' && <span className="badge badge-grey">Status: {p.status}</span>}
          </div>
          <h1 className="detail-title">{p.title}</h1>
          <p className="muted">{p.address || `${p.locality}, ${p.city}`}</p>
          <div className="row gap wrap detail-price">
            <div className="price big"><strong>{price.amount}</strong><span>{price.unit}</span></div>
            {p.deposit > 0 && !(p.property_type === 'lease' && p.lump_sum) && <span className="muted">Deposit {money(p.deposit)}</span>}
            {p.rating.count > 0 && <span><Stars value={p.rating.average} /> {p.rating.average.toFixed(1)} · {p.rating.count} review{p.rating.count > 1 ? 's' : ''}</span>}
          </div>

          {isOwner && <OwnerTools p={p} onChange={load} />}

          <section className="section">
            <h2>Key details</h2>
            <dl className="facts">
              {!shared && p.bhk > 0 && <Fact k="Bedrooms" v={`${p.bhk} BHK`} />}
              {p.area_sqft > 0 && <Fact k="Area" v={`${p.area_sqft.toLocaleString('en-IN')} sq ft`} />}
              <Fact k="Furnishing" v={FURNISHING_LABELS[p.furnishing]} />
              {shared && p.sharing_type && <Fact k="Room type" v={SHARING_LABELS[p.sharing_type] || p.sharing_type} />}
              {shared && p.gender_pref && <Fact k="For" v={GENDER_LABELS[p.gender_pref] || p.gender_pref} />}
              {shared && <Fact k="Meals" v={p.meals_included ? 'Included' : 'Not included'} />}
              {shared && p.open_beds != null && <Fact k="Beds available" v={p.open_beds} />}
              {shared && p.curfew && <Fact k="Curfew" v={p.curfew} />}
              {p.property_type === 'lease' && p.lease_type && <Fact k="Lease type" v={p.lease_type === 'commercial' ? 'Commercial' : 'Residential'} />}
              {p.property_type === 'lease' && p.lease_duration_months && <Fact k="Duration" v={`${p.lease_duration_months} months`} />}
              {p.property_type === 'lease' && p.lock_in_months && <Fact k="Lock-in" v={`${p.lock_in_months} months`} />}
              {p.property_type === 'lease' && p.lump_sum > 0 && <Fact k="Lump-sum (refundable)" v={money(p.lump_sum)} />}
              <Fact k="Listed" v={timeAgo(p.created_at)} />
            </dl>
          </section>

          {p.description && (
            <section className="section">
              <h2>About this place</h2>
              <p className="prewrap">{p.description}</p>
            </section>
          )}

          {p.amenities.length > 0 && (
            <section className="section">
              <h2>Amenities</h2>
              <ul className="chips">{p.amenities.map((a) => <li key={a}>{a}</li>)}</ul>
            </section>
          )}

          {p.video_url && <VideoTour url={p.video_url} />}
          <MapSection p={p} />
          <Reviews p={p} isOwner={isOwner} onChange={load} />
          <Comments p={p} />
        </div>

        <aside className="detail-side">
          <OwnerCard p={p} isOwner={isOwner} />
          <TrustCard trust={p.trust} />
          {p.fair_rent && <FairRent fr={p.fair_rent} rent={p.rent} />}
          {!isOwner && <TourCard p={p} />}
          {!isOwner && <ReportLink p={p} />}
        </aside>
      </div>
    </div>
  );
}

const Fact = ({ k, v }) => <div><dt>{k}</dt><dd>{v}</dd></div>;

function Gallery({ photos, title }) {
  const [i, setI] = useState(0);
  if (!photos.length) return <div className="gallery"><div className="gallery-main-wrap"><Photo className="gallery-main" alt={title} /></div></div>;
  return (
    <div className="gallery">
      <div className="gallery-main-wrap">
        <Photo src={photos[i]} alt={`${title} – photo ${i + 1}`} className="gallery-main" />
        {photos.length > 1 && (
          <>
            <button className="gallery-nav prev" onClick={() => setI((i - 1 + photos.length) % photos.length)} aria-label="Previous photo">‹</button>
            <button className="gallery-nav next" onClick={() => setI((i + 1) % photos.length)} aria-label="Next photo">›</button>
            <span className="gallery-count">{i + 1} / {photos.length}</span>
          </>
        )}
      </div>
      {photos.length > 1 && (
        <div className="thumbs">
          {photos.map((src, n) => (
            <button key={src} className={n === i ? 'active' : ''} onClick={() => setI(n)} aria-label={`Show photo ${n + 1}`}>
              <Photo src={src} alt="" />
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function OwnerTools({ p, onChange }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const confirm = async () => {
    setBusy(true);
    try { await api(`/properties/${p.id}/confirm-availability`, { method: 'POST' }); onChange(); } catch (e) { setError(e); } finally { setBusy(false); }
  };
  return (
    <div className="owner-tools">
      <ErrorBox error={error} />
      <span className="small"><b>Your listing.</b> Confirm availability every week to keep your Trust Score high.</span>
      <div className="row gap-sm">
        <button className="btn btn-primary btn-sm" disabled={busy} onClick={confirm}>Confirm still available</button>
        <Link className="btn btn-outline btn-sm" to={`/owner/edit/${p.id}`}>Edit listing</Link>
      </div>
    </div>
  );
}

function VideoTour({ url }) {
  const embed = youtubeEmbed(url);
  return (
    <section className="section">
      <h2>Video tour</h2>
      {embed ? (
        <div className="video-wrap"><iframe src={embed} title="Video tour" allowFullScreen loading="lazy" /></div>
      ) : (
        <a href={url} target="_blank" rel="noreferrer" className="btn btn-outline">Watch the video tour ↗</a>
      )}
    </section>
  );
}

function MapSection({ p }) {
  const [show, setShow] = useState(true);
  return (
    <section className="section">
      <div className="row between wrap gap-sm">
        <h2>Location &amp; Google Maps</h2>
        <div className="row gap-sm wrap">
          <a className="btn btn-outline btn-sm" href={mapsLink(p)} target="_blank" rel="noreferrer">Open in Google Maps ↗</a>
          <a className="btn btn-outline btn-sm" href={directionsLink(p)} target="_blank" rel="noreferrer">Get directions ↗</a>
          <a className="btn btn-outline btn-sm" href={googleMapsSearchUrl(`${TYPE_LABELS[p.property_type] || 'Rentals'} in ${p.locality}, ${p.city}`)} target="_blank" rel="noreferrer">
            Similar nearby on Maps ↗
          </a>
          <button className="btn btn-ghost btn-sm" onClick={() => setShow(!show)}>{show ? 'Hide map' : 'Show map here'}</button>
        </div>
      </div>
      <p className="muted small">{p.address || `${p.locality}, ${p.city}`}</p>
      {show && <div className="map-wrap"><iframe title={`Google Maps — ${p.title}`} src={mapEmbed(p)} loading="lazy" referrerPolicy="no-referrer-when-downgrade" /></div>}
    </section>
  );
}

function OwnerCard({ p, isOwner }) {
  const { user } = useAuth();
  const nav = useNavigate();
  const [text, setText] = useState('Hi, is this still available?');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const send = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const c = await api('/chat/conversations', { method: 'POST', body: { property_id: p.id, text } });
      nav(`/messages/${c.id}`);
    } catch (err) { setError(err); setBusy(false); }
  };

  const startCall = async () => {
    setBusy(true);
    setError(null);
    try {
      const c = await api('/chat/conversations', { method: 'POST', body: { property_id: p.id, text: '' } });
      const room = await api('/calls', { method: 'POST', body: { conversation_id: c.id } });
      nav(`/call/${room.id}`);
    } catch (err) { setError(err); setBusy(false); }
  };

  return (
    <div className="card side-card">
      <div className="row gap-sm">
        <span className="avatar lg">O</span>
        <div>
          <strong>{p.owner?.kyc_status === 'verified' ? 'Verified owner' : 'Property owner'}</strong>
          <div className="small muted">Member since {new Date((p.owner?.member_since || '').replace(' ', 'T') + 'Z').getFullYear() || '—'}</div>
        </div>
      </div>
      <div className="mt-sm"><VerifiedBadge status={p.owner?.kyc_status} /></div>
      {isOwner ? null : user ? (
        <form onSubmit={send} className="form mt">
          <ErrorBox error={error} />
          <textarea rows={3} value={text} onChange={(e) => setText(e.target.value)} aria-label="Message to owner" required />
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Sending…' : 'Message owner'}</button>
          <button type="button" className="btn btn-outline btn-block mt-sm" disabled={busy} onClick={startCall}>Video call (in portal)</button>
          <p className="tiny muted center">For your privacy, phone numbers and emails are never shared. Communicate only through RentPlus.</p>
        </form>
      ) : (
        <Link to="/login" state={{ from: `/property/${p.id}` }} className="btn btn-primary btn-block mt">Sign in to contact owner</Link>
      )}
    </div>
  );
}

function TrustCard({ trust }) {
  return (
    <div className="card side-card">
      <div className="row between">
        <h3>Trust Score</h3>
        <span className={`trust-big trust-${trust.level}`}>{trust.score}<small>/100</small></span>
      </div>
      <div className="bar"><span className={`trust-bg-${trust.level}`} style={{ width: `${trust.score}%` }} /></div>
      <ul className="trust-list">
        {trust.breakdown.map((b) => (
          <li key={b.key}>
            <span className={b.points === b.max ? 'ok' : b.points === 0 ? 'bad' : 'mid'}>{b.points === b.max ? '✓' : b.points === 0 ? '✕' : '•'}</span>
            <span className="grow">{b.label}</span>
            <span className="muted small">{b.points}/{b.max}</span>
          </li>
        ))}
      </ul>
    </div>
  );
}

function FairRent({ fr, rent }) {
  const [low, high] = fr.range;
  const min = Math.min(low * 0.75, rent);
  const max = Math.max(high * 1.25, rent);
  const pos = (v) => `${Math.max(0, Math.min(100, ((v - min) / (max - min)) * 100))}%`;
  const label = { fair: 'Fair price', below_market: 'Below market', above_market: 'Above market' }[fr.label];
  return (
    <div className="card side-card">
      <div className="row between">
        <h3>Fair-rent check</h3>
        <span className={`badge ${fr.label === 'above_market' ? 'badge-red' : 'badge-green'}`}>{label}</span>
      </div>
      <div className="gauge">
        <div className="gauge-fair" style={{ left: pos(low), width: `calc(${pos(high)} - ${pos(low)})` }} />
        <div className="gauge-marker" style={{ left: pos(rent) }} title="Asking rent" />
      </div>
      <div className="row between small muted"><span>{money(low)}</span><span>{money(high)}</span></div>
      <p className="small">Estimated fair rent is <b>{money(fr.predicted_rent)}</b>; the asking rent is <b>{money(rent)}</b>.</p>
      <p className="tiny muted">{fr.source === 'ai-service' ? 'From the RentPlus AI service' : 'From the built-in estimator (AI service offline)'} · {fr.model_version}</p>
    </div>
  );
}

function TourCard({ p }) {
  const { user } = useAuth();
  const [mode, setMode] = useState('in_person');
  const [when, setWhen] = useState('');
  const [note, setNote] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    setError(null);
    try {
      await api(`/properties/${p.id}/tours`, { method: 'POST', body: { mode, scheduled_at: new Date(when).toISOString(), note } });
      setDone(true);
    } catch (err) { setError(err); }
  };

  const minDate = new Date(Date.now() + 36e5 - new Date().getTimezoneOffset() * 6e4).toISOString().slice(0, 16);

  return (
    <div className="card side-card">
      <h3>Schedule a tour</h3>
      {!user ? (
        <p className="small"><Link to="/login" state={{ from: `/property/${p.id}` }}>Sign in</Link> to book an in-person or video tour.</p>
      ) : done ? (
        <div className="alert alert-success">Tour requested! The owner will confirm it. See <Link to="/tours">your tours</Link>.</div>
      ) : (
        <form className="form" onSubmit={submit}>
          <ErrorBox error={error} />
          <div className="seg">
            <button type="button" className={mode === 'in_person' ? 'active' : ''} onClick={() => setMode('in_person')}>In person</button>
            <button type="button" className={mode === 'video' ? 'active' : ''} onClick={() => setMode('video')}>Video call</button>
          </div>
          <label>Date and time<input type="datetime-local" min={minDate} value={when} onChange={(e) => setWhen(e.target.value)} required /></label>
          <label><span>Note <span className="muted">(optional)</span></span><input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Anything the owner should know" /></label>
          <button className="btn btn-outline btn-block">Request tour</button>
        </form>
      )}
    </div>
  );
}

function ReportLink({ p }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('not_available');
  const [details, setDetails] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);
  if (!user) return null;
  if (done) return <p className="small muted center">Thanks — our team will review your report.</p>;
  if (!open) return <button className="link-btn small center-block" onClick={() => setOpen(true)}>⚑ Report this listing</button>;
  const submit = async (e) => {
    e.preventDefault();
    try { await api(`/properties/${p.id}/report`, { method: 'POST', body: { reason, details } }); setDone(true); } catch (err) { setError(err); }
  };
  return (
    <form className="card side-card form" onSubmit={submit}>
      <h3>Report listing</h3>
      <ErrorBox error={error} />
      <select value={reason} onChange={(e) => setReason(e.target.value)} aria-label="Reason">
        <option value="not_available">No longer available</option>
        <option value="misleading">Photos or details are misleading</option>
        <option value="broker">Lister is a broker, not the owner</option>
        <option value="fake_owner">Fake owner</option>
        <option value="scam">Asked for money before visit (scam)</option>
        <option value="other">Other</option>
      </select>
      <textarea rows={2} value={details} onChange={(e) => setDetails(e.target.value)} placeholder="Details (optional)" />
      <div className="row gap-sm"><button className="btn btn-danger btn-sm">Submit report</button><button type="button" className="btn btn-ghost btn-sm" onClick={() => setOpen(false)}>Cancel</button></div>
    </form>
  );
}

function Reviews({ p, isOwner, onChange }) {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [rating, setRating] = useState(0);
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const [reply, setReply] = useState({});

  const load = useCallback(() => api(`/properties/${p.id}/reviews`).then((d) => setItems(d.items)).catch(setError), [p.id]);
  useEffect(() => { load(); }, [load]);

  const submit = async (e) => {
    e.preventDefault();
    if (!rating) return setError(new Error('Please choose a star rating'));
    setError(null);
    try { await api(`/properties/${p.id}/reviews`, { method: 'POST', body: { rating, text } }); setRating(0); setText(''); load(); onChange(); } catch (err) { setError(err); }
  };
  const sendReply = async (rid) => {
    try { await api(`/properties/${p.id}/reviews/${rid}/reply`, { method: 'POST', body: { text: reply[rid] } }); setReply({ ...reply, [rid]: undefined }); load(); } catch (err) { setError(err); }
  };

  return (
    <section className="section">
      <h2>Ratings & reviews {p.rating.count > 0 && <span className="muted small">· {p.rating.average.toFixed(1)} average</span>}</h2>
      <ErrorBox error={error} />
      {user && !isOwner && (
        <form className="card review-form form" onSubmit={submit}>
          <div className="row gap-sm"><span className="small">Your rating:</span><Stars value={rating} size={24} onChange={setRating} /></div>
          <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="How was your visit or stay?" />
          <button className="btn btn-primary btn-sm self-start">Post review</button>
        </form>
      )}
      {items.length === 0 && <p className="muted">No reviews yet.</p>}
      <ul className="review-list">
        {items.map((r) => (
          <li key={r.id}>
            <div className="row between"><strong>{r.user_name}</strong><span className="small muted">{timeAgo(r.created_at)}</span></div>
            <Stars value={r.rating} size={14} />
            {r.text && <p>{r.text}</p>}
            {r.owner_reply && <div className="owner-reply"><b>Owner reply:</b> {r.owner_reply}</div>}
            {isOwner && !r.owner_reply && (
              reply[r.id] === undefined ? (
                <button className="link-btn small" onClick={() => setReply({ ...reply, [r.id]: '' })}>Reply</button>
              ) : (
                <div className="row gap-sm mt-sm">
                  <input className="grow" value={reply[r.id]} onChange={(e) => setReply({ ...reply, [r.id]: e.target.value })} placeholder="Write a reply" />
                  <button className="btn btn-primary btn-sm" onClick={() => sendReply(r.id)}>Send</button>
                </div>
              )
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

function Comments({ p }) {
  const { user } = useAuth();
  const [items, setItems] = useState([]);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState(null);
  const [replyText, setReplyText] = useState('');
  const [error, setError] = useState(null);

  const load = useCallback(() => api(`/properties/${p.id}/comments`).then((d) => setItems(d.items)).catch(setError), [p.id]);
  useEffect(() => { load(); }, [load]);

  const post = async (body) => {
    setError(null);
    try { await api(`/properties/${p.id}/comments`, { method: 'POST', body }); load(); return true; } catch (err) { setError(err); return false; }
  };
  const remove = async (cid) => {
    try { await api(`/properties/${p.id}/comments/${cid}`, { method: 'DELETE' }); load(); } catch (err) { setError(err); }
  };

  const Line = ({ c }) => (
    <div className="comment">
      <div className="row gap-sm wrap">
        <strong>{c.user_name}</strong>
        {c.is_owner && <span className="badge badge-teal tiny-badge">Owner</span>}
        <span className="small muted">{timeAgo(c.created_at)}</span>
        {user && (user.id === c.user_id || user.role === 'admin') && <button className="link-btn tiny" onClick={() => remove(c.id)}>Delete</button>}
      </div>
      <p>{c.text}</p>
    </div>
  );

  return (
    <section className="section">
      <h2>Questions & answers</h2>
      <p className="muted small">Ask the property owner a question publicly — only the owner can answer.</p>
      <ErrorBox error={error} />
      {user && user.id !== p.owner_id ? (
        <form className="row gap-sm" onSubmit={async (e) => { e.preventDefault(); if (text.trim() && (await post({ text }))) setText(''); }}>
          <input className="grow" value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask a question about this place" aria-label="Your question" />
          <button className="btn btn-primary">Ask</button>
        </form>
      ) : user ? (
        <p className="small muted">Only tenants can ask questions here. Answer the questions above as the property owner.</p>
      ) : (
        <p className="small"><Link to="/login" state={{ from: `/property/${p.id}` }}>Sign in</Link> to ask a question.</p>
      )}
      <ul className="comment-list">
        {items.map((c) => (
          <li key={c.id}>
            <Line c={c} />
            <div className="replies">
              {c.replies.map((r) => <Line key={r.id} c={r} />)}
              {user && user.id === p.owner_id && (replyTo === c.id ? (
                <form className="row gap-sm" onSubmit={async (e) => { e.preventDefault(); if (replyText.trim() && (await post({ text: replyText, parent_id: c.id }))) { setReplyText(''); setReplyTo(null); } }}>
                  <input className="grow" autoFocus value={replyText} onChange={(e) => setReplyText(e.target.value)} placeholder="Write your answer" />
                  <button className="btn btn-primary btn-sm">Answer</button>
                </form>
              ) : (
                <button className="link-btn small" onClick={() => { setReplyTo(c.id); setReplyText(''); }}>Answer</button>
              ))}
              {user && user.id !== p.owner_id && c.replies.length === 0 && <span className="tiny muted">Awaiting the owner&apos;s answer</span>}
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
