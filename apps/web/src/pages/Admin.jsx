import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBox, Spinner, TrustPill, VerifiedBadge } from '../components/ui.jsx';
import { TYPE_LABELS, priceLine, timeAgo } from '../format.js';

const REASONS = { not_available: 'No longer available', misleading: 'Misleading details', broker: 'Broker, not owner', fake_owner: 'Fake owner', scam: 'Possible scam', other: 'Other' };

export default function Admin() {
  const [tab, setTab] = useState('owners');
  const [stats, setStats] = useState(null);
  const [error, setError] = useState(null);
  const loadStats = useCallback(() => api('/admin/stats').then(setStats).catch(setError), []);
  useEffect(() => { loadStats(); }, [loadStats]);

  return (
    <div className="container page">
      <h1>Admin console</h1>
      <ErrorBox error={error} />
      {stats && (
        <div className="stat-row">
          <Stat label="Users" value={stats.users} />
          <Stat label="Active listings" value={`${stats.active_listings} / ${stats.listings}`} />
          <Stat label="Pending verifications" value={stats.pending_kyc} warn={stats.pending_kyc > 0} />
          <Stat label="Open reports" value={stats.open_reports} warn={stats.open_reports > 0} />
          <Stat label="AI service" value={stats.ai_service.online ? 'Online' : 'Offline (fallback)'} />
        </div>
      )}
      <div className="tabs">
        {[['owners', 'Owner verification'], ['reports', 'Reports'], ['listings', 'Listings & duplicates']].map(([k, l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'owners' && <Owners onChange={loadStats} />}
      {tab === 'reports' && <Reports onChange={loadStats} />}
      {tab === 'listings' && <Listings />}
    </div>
  );
}

const Stat = ({ label, value, warn }) => (
  <div className={`card stat ${warn ? 'warn' : ''}`}><span className="small muted">{label}</span><strong>{value}</strong></div>
);

function Owners({ onChange }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api('/admin/owners').then((d) => setItems(d.items)).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const set = async (id, kyc_status) => {
    try { await api(`/admin/owners/${id}`, { method: 'PATCH', body: { kyc_status } }); load(); onChange(); } catch (e) { setError(e); }
  };
  if (!items) return <Spinner />;
  return (
    <>
      <ErrorBox error={error} />
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Owner</th><th>Contact</th><th>Listings</th><th>Status</th><th /></tr></thead>
          <tbody>
            {items.map((u) => (
              <tr key={u.id}>
                <td><strong>{u.name}</strong><div className="tiny muted">joined {timeAgo(u.created_at)}</div></td>
                <td className="small">{u.email}<br />{u.phone}</td>
                <td>{u.listings}</td>
                <td><VerifiedBadge status={u.kyc_status} /></td>
                <td className="nowrap">
                  {u.kyc_status !== 'verified' && <button className="btn btn-primary btn-sm" onClick={() => set(u.id, 'verified')}>Approve</button>}{' '}
                  {u.kyc_status === 'pending' && <button className="btn btn-ghost btn-sm" onClick={() => set(u.id, 'rejected')}>Reject</button>}
                  {u.kyc_status === 'verified' && <button className="btn btn-ghost btn-sm" onClick={() => set(u.id, 'pending')}>Revoke</button>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

function Reports({ onChange }) {
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api('/admin/reports').then((d) => setItems(d.items)).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const set = async (id, status) => {
    try { await api(`/admin/reports/${id}`, { method: 'PATCH', body: { status } }); load(); onChange(); } catch (e) { setError(e); }
  };
  if (!items) return <Spinner />;
  if (!items.length) return <p className="muted">No reports. 🎉</p>;
  return (
    <>
      <ErrorBox error={error} />
      <ul className="list-cards">
        {items.map((r) => (
          <li key={r.id} className="card list-card">
            <div className="grow">
              <Link to={`/property/${r.property_id}`}><strong>{r.property_title}</strong></Link>
              <div className="small"><b>{REASONS[r.reason] || r.reason}</b>{r.details ? ` — ${r.details}` : ''}</div>
              <div className="tiny muted">by {r.reporter_name} · {timeAgo(r.created_at)}</div>
            </div>
            <div className="col gap-sm end">
              <span className={`badge ${r.status === 'open' ? 'badge-red' : 'badge-grey'}`}>{r.status}</span>
              {r.status === 'open' ? (
                <div className="row gap-sm">
                  <button className="btn btn-primary btn-sm" onClick={() => set(r.id, 'resolved')}>Resolve</button>
                  <button className="btn btn-ghost btn-sm" onClick={() => set(r.id, 'dismissed')}>Dismiss</button>
                </div>
              ) : <button className="link-btn small" onClick={() => set(r.id, 'open')}>Reopen</button>}
            </div>
          </li>
        ))}
      </ul>
    </>
  );
}

function Listings() {
  const [items, setItems] = useState(null);
  const [dups, setDups] = useState({});
  const [error, setError] = useState(null);
  useEffect(() => { api('/admin/properties').then((d) => setItems(d.items)).catch(setError); }, []);
  const check = async (id) => {
    setDups((d) => ({ ...d, [id]: 'loading' }));
    try { const r = await api(`/admin/properties/${id}/duplicate-check`, { method: 'POST' }); setDups((d) => ({ ...d, [id]: r })); } catch (e) { setError(e); }
  };
  if (!items) return <Spinner />;
  return (
    <>
      <ErrorBox error={error} />
      <div className="table-wrap">
        <table className="table">
          <thead><tr><th>Listing</th><th>Owner</th><th>Price</th><th>Trust</th><th>Duplicates</th></tr></thead>
          <tbody>
            {items.map((p) => {
              const d = dups[p.id];
              return (
                <tr key={p.id}>
                  <td><Link to={`/property/${p.id}`}><strong>{p.title}</strong></Link><div className="tiny muted">{TYPE_LABELS[p.property_type]} · {p.locality} · {p.status}</div></td>
                  <td className="small">{p.owner?.name}</td>
                  <td className="small nowrap">{priceLine(p).amount}</td>
                  <td><TrustPill trust={p.trust} /></td>
                  <td className="small">
                    {!d && <button className="btn btn-outline btn-sm" onClick={() => check(p.id)}>Run check</button>}
                    {d === 'loading' && 'Checking…'}
                    {d && d !== 'loading' && (
                      d.status === 'clear' ? <span className="badge badge-green">Clear</span> : (
                        <div>
                          <span className={`badge ${d.status === 'confirmed_duplicate' ? 'badge-red' : 'badge-amber'}`}>{d.status.replace('_', ' ')}</span>
                          {d.matches.map((m) => <div key={m.property_id} className="tiny"><Link to={`/property/${m.property_id}`}>{m.title}</Link> ({Math.round(m.score * 100)}%)</div>)}
                        </div>
                      )
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </>
  );
}
