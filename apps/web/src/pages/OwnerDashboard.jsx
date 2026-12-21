import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, updateStoredUser } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Empty, ErrorBox, Photo, Spinner, TrustPill, VerifiedBadge } from '../components/ui.jsx';
import { TYPE_LABELS, priceLine, timeAgo } from '../format.js';

export default function OwnerDashboard() {
  const { user } = useAuth();
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api('/properties/mine').then((d) => setItems(d.items)).catch(setError), []);
  useEffect(() => {
    load();
    api('/auth/me').then((d) => updateStoredUser(d.user)).catch(() => {});
  }, [load]);

  const act = async (fn) => { setError(null); try { await fn(); await load(); } catch (e) { setError(e); } };
  const confirm = (p) => act(() => api(`/properties/${p.id}/confirm-availability`, { method: 'POST' }));
  const setStatus = (p, status) => act(() => api(`/properties/${p.id}`, { method: 'PATCH', body: { status } }));
  const remove = (p) => { if (window.confirm(`Delete “${p.title}”? This cannot be undone.`)) act(() => api(`/properties/${p.id}`, { method: 'DELETE' })); };

  const stale = items?.filter((p) => p.status === 'active' && p.availability.state !== 'fresh').length || 0;

  return (
    <div className="container page">
      <div className="row between wrap gap">
        <div>
          <h1>My listings</h1>
          <p className="muted">Hello {user.name.split(' ')[0]} — manage your properties, availability and verification.</p>
        </div>
        <Link to="/owner/new" className="btn btn-primary">+ Add a listing</Link>
      </div>

      {user.role === 'owner' && <KycCard user={user} />}
      <ErrorBox error={error} />
      {stale > 0 && (
        <div className="alert alert-warn">{stale} active listing{stale > 1 ? 's need' : ' needs'} an availability confirmation. Confirming keeps your Trust Score high.</div>
      )}

      {!items ? <Spinner /> : items.length === 0 ? (
        <Empty title="You haven't listed anything yet">Add your first property — it takes about two minutes.</Empty>
      ) : (
        <ul className="list-cards">
          {items.map((p) => (
            <li key={p.id} className="card owner-row">
              <Photo src={p.photos[0]} alt="" className="owner-thumb" />
              <div className="grow">
                <div className="row gap-sm wrap">
                  <Link to={`/property/${p.id}`}><strong>{p.title}</strong></Link>
                  <span className="badge badge-teal">{TYPE_LABELS[p.property_type]}</span>
                  {p.status !== 'active' && <span className="badge badge-grey">{p.status}</span>}
                </div>
                <div className="small muted">{p.locality} · {priceLine(p).amount}{priceLine(p).unit} · listed {timeAgo(p.created_at)}</div>
                <div className="row gap-sm wrap mt-sm">
                  <TrustPill trust={p.trust} />
                  <span className={`badge ${p.availability.state === 'fresh' ? 'badge-green' : p.availability.state === 'grace' ? 'badge-amber' : 'badge-red'}`}>{p.availability.label}</span>
                  {p.rating.count > 0 && <span className="small">★ {p.rating.average.toFixed(1)} ({p.rating.count})</span>}
                  {p.open_reports > 0 && <span className="badge badge-red">{p.open_reports} open report{p.open_reports > 1 ? 's' : ''}</span>}
                </div>
              </div>
              <div className="owner-actions">
                <button className="btn btn-primary btn-sm" onClick={() => confirm(p)}>Confirm available</button>
                <Link className="btn btn-outline btn-sm" to={`/owner/edit/${p.id}`}>Edit</Link>
                {p.status === 'active' ? (
                  <button className="btn btn-ghost btn-sm" onClick={() => setStatus(p, 'rented')}>Mark rented</button>
                ) : (
                  <button className="btn btn-ghost btn-sm" onClick={() => setStatus(p, 'active')}>Make active</button>
                )}
                <button className="btn btn-ghost btn-sm danger-text" onClick={() => remove(p)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KycCard({ user }) {
  const [consent, setConsent] = useState(false);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await api('/owner/kyc', { method: 'POST', body: { consent } });
      const d = await api('/auth/me');
      updateStoredUser(d.user);
    } catch (e) { setError(e); } finally { setBusy(false); }
  };

  if (user.kyc_status === 'verified') {
    return <div className="card kyc-card ok"><VerifiedBadge status="verified" /> <span className="small">Your identity is verified. Tenants see a verified badge on all your listings.</span></div>;
  }
  return (
    <div className="card kyc-card">
      <div className="row gap-sm wrap"><h3>Owner verification</h3><VerifiedBadge status={user.kyc_status} /></div>
      {user.kyc_status === 'pending' ? (
        <p className="small">Your verification request is with the RentPlus team. Verified owners get up to 30 extra Trust Score points.</p>
      ) : (
        <>
          <p className="small">Verify your identity to earn the verified badge and up to 30 Trust Score points. <b>Sandbox mode:</b> no real ID is collected.</p>
          <ErrorBox error={error} />
          <label className="check small">
            <input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
            I consent to RentPlus processing my identity details for verification under the DPDP Act 2023.
          </label>
          <button className="btn btn-primary btn-sm" disabled={!consent || busy} onClick={submit}>Start verification</button>
        </>
      )}
    </div>
  );
}
