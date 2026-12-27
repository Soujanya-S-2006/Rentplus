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
      <p className="muted small">All actions are server-authorized and audit-logged. Sandbox mode: documents are manually reviewed (no real government verification).</p>
      <ErrorBox error={error} />
      {stats && (
        <div className="stat-row">
          <Stat label="Users" value={stats.users} />
          <Stat label="Tenants / Owners" value={`${stats.tenants} / ${stats.owners}`} />
          <Stat label="Verified owners" value={stats.verified_owners} />
          <Stat label="Pending KYC" value={stats.pending_kyc} warn={stats.pending_kyc > 0} />
          <Stat label="Rejected KYC" value={stats.rejected_kyc} />
          <Stat label="Pending property verification" value={stats.pending_property_verification} warn={stats.pending_property_verification > 0} />
          <Stat label="Approved properties" value={stats.approved_properties} />
          <Stat label="Rejected properties" value={stats.rejected_properties} />
          <Stat label="Open reports" value={stats.open_reports} warn={stats.open_reports > 0} />
          <Stat label="AI service" value={stats.ai_service.online ? 'Online' : 'Offline (fallback)'} />
        </div>
      )}
      <div className="tabs">
        {[['owners','Owner KYC'],['properties','Property verification'],['users','Users'],['reports','Reports'],['audit','Audit logs']].map(([k,l]) => (
          <button key={k} className={`tab ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>{l}</button>
        ))}
      </div>
      {tab === 'owners' && <Owners onChange={loadStats} />}
      {tab === 'properties' && <Properties onChange={loadStats} />}
      {tab === 'users' && <Users onChange={loadStats} />}
      {tab === 'reports' && <Reports onChange={loadStats} />}
      {tab === 'audit' && <AuditLogs />}
    </div>
  );
}

const Stat = ({ label, value, warn }) => (<div className={`card stat ${warn ? 'warn' : ''}`}><span className="small muted">{label}</span><strong>{value}</strong></div>);

function Owners({ onChange }) {
  const [items, setItems] = useState(null); const [error, setError] = useState(null); const [selected, setSelected] = useState(null);
  const load = useCallback(() => api('/admin/owners').then((d) => setItems(d.items)).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const act = async (fn) => { try { await fn(); load(); onChange(); } catch(e){ setError(e); } };
  if (!items) return <Spinner />;
  return (<>
    <ErrorBox error={error} />
    <div className="table-wrap"><table className="table"><thead><tr><th>Owner</th><th>Contact</th><th>Listings</th><th>KYC</th><th>Actions</th></tr></thead><tbody>
      {items.map((u) => (<tr key={u.id}>
        <td><strong>{u.name}</strong><div className="tiny muted">joined {timeAgo(u.created_at)}</div>{u.full_legal_name && <div className="tiny muted">Legal: {u.full_legal_name}</div>}</td>
        <td className="small">{u.email}<br />{u.phone}</td>
        <td>{u.listings}</td>
        <td><VerifiedBadge status={u.kyc_status} /><div className="tiny muted">{(u.kyc_detail_status||'NOT_SUBMITTED').replaceAll('_',' ')}</div>{u.rejection_reason && <div className="tiny danger-text">{u.rejection_reason}</div>}</td>
        <td className="nowrap">
          {u.kyc_id && <button className="btn btn-outline btn-sm" onClick={() => setSelected(u.kyc_id)}>Review</button>}{' '}
          {u.kyc_status !== 'verified' && <button className="btn btn-primary btn-sm" onClick={() => act(()=>api(`/admin/owners/${u.id}`,{method:'PATCH', body:{kyc_status:'verified'}}))}>Approve</button>}{' '}
          {u.kyc_status !== 'rejected' && <button className="btn btn-ghost btn-sm" onClick={() => { const reason = prompt('Rejection reason (required):'); if(reason) act(()=>api(`/admin/kyc/${u.kyc_id}`,{method:'PATCH', body:{status:'REJECTED', reason}})); }}>Reject</button>}
        </td>
      </tr>))}
    </tbody></table></div>
    {selected && <KycReview kycId={selected} onClose={()=>setSelected(null)} onChanged={()=>{load(); onChange();}} />}
  </>);
}

function KycReview({ kycId, onClose, onChanged }) {
  const [k, setK] = useState(null); const [error, setError] = useState(null); const [reason, setReason] = useState('');
  const load = useCallback(()=>api(`/admin/kyc/${kycId}`).then(setK).catch(setError),[kycId]);
  useEffect(()=>{load();},[load]);
  const act = async (status) => { try { await api(`/admin/kyc/${kycId}`, { method:'PATCH', body:{ status, reason } }); onChanged(); load(); } catch(e){ setError(e);} };
  if (!k) return <div className="card mt"><Spinner /></div>;
  return <div className="card mt"><div className="row between"><h3>KYC review: {k.owner_name}</h3><button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>
    <ErrorBox error={error} />
    <div className="small"><b>Email:</b> {k.owner_email} ? <b>Phone:</b> {k.owner_phone} ? <b>Status:</b> {k.status}</div>
    <div className="small"><b>Legal name:</b> {k.full_legal_name} ? <b>Address:</b> {k.address}</div>
    <div className="small"><b>Identity:</b> {k.identity_doc_type||'-'} ? <b>Address doc:</b> {k.address_doc_type||'-'} ? <b>Ownership/auth:</b> {k.ownership_doc_type||'-'}</div>
    <div className="small mt-sm"><b>Documents:</b> {k.documents?.length ? k.documents.map(d => <a key={d.id} className="badge badge-grey" style={{marginRight:6}} href={`/api/admin/kyc/${k.id}/documents/${d.id}`} target="_blank" rel="noreferrer">{d.doc_type}: {d.original_name}</a>) : 'No documents uploaded'}</div>
    <label className="mt-sm">Reason (required for reject/resubmission)<input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Reason shown to owner" /></label>
    <div className="row gap-sm wrap mt-sm">
      <button className="btn btn-outline btn-sm" onClick={()=>act('UNDER_REVIEW')}>Mark under review</button>
      <button className="btn btn-primary btn-sm" onClick={()=>act('VERIFIED')}>Approve</button>
      <button className="btn btn-ghost btn-sm" onClick={()=>act('RESUBMISSION_REQUIRED')}>Request resubmission</button>
      <button className="btn btn-danger btn-sm" onClick={()=>act('REJECTED')}>Reject</button>
    </div>
    <details className="small mt-sm"><summary>History</summary><ul>{k.history?.map(h=><li key={h.id}>{h.created_at} ? {h.action} {h.from_status||''}?{h.to_status||''} {h.reason?`(${h.reason})`:''} {h.actor_name?`by ${h.actor_name}`:''}</li>)}</ul></details>
  </div>;
}

function Properties({ onChange }) {
  const [items, setItems] = useState(null); const [error, setError] = useState(null); const [selected, setSelected] = useState(null); const [dups, setDups] = useState({});
  const load = useCallback(()=>api('/admin/properties').then(d=>setItems(d.items)).catch(setError),[]);
  useEffect(()=>{load();},[load]);
  const review = async (id, status) => { const reason = ['REJECTED','SUSPENDED'].includes(status) ? prompt('Reason (required):') : ''; if (['REJECTED','SUSPENDED'].includes(status) && !reason) return; try { await api(`/admin/properties/${id}/verification`,{method:'PATCH',body:{status, reason}}); load(); onChange(); } catch(e){setError(e);} };
  const check = async (id) => { setDups(d=>({...d,[id]:'loading'})); try { const r = await api(`/admin/properties/${id}/duplicate-check`, { method:'POST' }); setDups(d=>({...d,[id]:r})); } catch(e){setError(e);} };
  if (!items) return <Spinner />;
  return (<><ErrorBox error={error} /><div className="table-wrap"><table className="table"><thead><tr><th>Listing</th><th>Owner</th><th>Price</th><th>Verification</th><th>Actions</th></tr></thead><tbody>
    {items.map((p)=>{ const d=dups[p.id]; return (<tr key={p.id}>
      <td><Link to={`/property/${p.id}`}><strong>{p.title}</strong></Link><div className="tiny muted">{TYPE_LABELS[p.property_type]} ? {p.locality} ? listing:{p.status}</div></td>
      <td className="small">{p.owner?.name}<div className="tiny muted">KYC: {p.owner?.kyc_status}</div></td>
      <td className="small nowrap">{priceLine(p).amount}</td>
      <td><span className={`badge ${p.verification_status==='APPROVED'?'badge-green':p.verification_status==='PENDING_VERIFICATION'||p.verification_status==='UNDER_REVIEW'?'badge-amber':'badge-red'}`}>{(p.verification_status||'').replaceAll('_',' ')}</span>{p.verification_reason && <div className="tiny danger-text">{p.verification_reason}</div>}<div className="mt-sm"><TrustPill trust={p.trust} /></div></td>
      <td className="small">
        <div className="row gap-sm wrap">
          <button className="btn btn-outline btn-sm" onClick={()=>setSelected(p.id)}>Review</button>
          <button className="btn btn-primary btn-sm" onClick={()=>review(p.id,'APPROVED')}>Approve</button>
          <button className="btn btn-ghost btn-sm" onClick={()=>review(p.id,'REJECTED')}>Reject</button>
          <button className="btn btn-ghost btn-sm" onClick={()=>review(p.id,'SUSPENDED')}>Suspend</button>
          {!d && <button className="btn btn-outline btn-sm" onClick={()=>check(p.id)}>Dup check</button>}
        </div>
        {d === 'loading' && 'Checking?'} {d && d!=='loading' && (d.status==='clear' ? <span className="badge badge-green">Clear</span> : <span className={`badge ${d.status==='confirmed_duplicate'?'badge-red':'badge-amber'}`}>{d.status} ({Math.round((d.score||0)*100)}%)</span>)}
      </td>
    </tr>);})}
  </tbody></table></div>
  {selected && <PropertyReview id={selected} onClose={()=>setSelected(null)} />}</>);
}

function PropertyReview({ id, onClose }) {
  const [d, setD] = useState(null); const [error, setError] = useState(null);
  useEffect(()=>{ api(`/admin/properties/${id}/verification`).then(setD).catch(setError); },[id]);
  if (!d) return <div className="card mt">{error?<ErrorBox error={error}/>:<Spinner/>}</div>;
  return <div className="card mt"><div className="row between"><h3>Property review</h3><button className="btn btn-ghost btn-sm" onClick={onClose}>Close</button></div>
    <ErrorBox error={error} />
    <div className="small"><b>{d.property.title}</b> ? {d.property.locality} ? {d.verification.status}</div>
    <div className="small mt-sm"><b>Documents:</b> {d.documents?.length ? d.documents.map(doc => <a key={doc.id} className="badge badge-grey" style={{marginRight:6}} href={`/api/admin/property-documents/${doc.id}`} target="_blank" rel="noreferrer">{doc.doc_type}: {doc.original_name}</a>) : 'No ownership/authorization documents uploaded'}</div>
    <details className="small mt-sm"><summary>History</summary><ul>{d.history?.map(h=><li key={h.id}>{h.created_at} ? {h.action} {h.from_status||''}?{h.to_status||''} {h.reason?`(${h.reason})`:''} {h.actor_name?`by ${h.actor_name}`:''}</li>)}</ul></details>
  </div>;
}

function Users({ onChange }) {
  const [items, setItems] = useState(null); const [error, setError] = useState(null);
  const load = useCallback(()=>api('/admin/users').then(d=>setItems(d.items)).catch(setError),[]);
  useEffect(()=>{load();},[load]);
  const act = async (fn) => { try { await fn(); load(); onChange(); } catch(e){ setError(e);} };
  if (!items) return <Spinner />;
  return (<><ErrorBox error={error} /><div className="table-wrap"><table className="table"><thead><tr><th>User</th><th>Role</th><th>Status</th><th>Verified</th><th>Actions</th></tr></thead><tbody>
    {items.map(u => (<tr key={u.id}><td><strong>{u.name}</strong><div className="tiny muted">{u.email}</div></td><td>{u.role}</td><td><span className={`badge ${u.status==='suspended'?'badge-red':'badge-green'}`}>{u.status||'active'}</span></td><td className="tiny">email:{u.email_verified_at?'yes':'no'} phone:{u.phone_verified_at?'yes':'no'}</td>
      <td className="row gap-sm wrap">{u.role!=='admin' && (u.status==='suspended' ? <button className="btn btn-primary btn-sm" onClick={()=>act(()=>api(`/admin/users/${u.id}/status`,{method:'PATCH',body:{status:'active'}}))}>Reactivate</button> : <button className="btn btn-ghost btn-sm" onClick={()=>{const reason=prompt('Reason for suspension:')||''; act(()=>api(`/admin/users/${u.id}/status`,{method:'PATCH',body:{status:'suspended',reason}}));}}>Suspend</button>)}
      <button className="btn btn-outline btn-sm" onClick={()=>act(()=>api(`/admin/users/${u.id}/revoke-sessions`,{method:'POST'}))}>Revoke sessions</button></td></tr>))}
  </tbody></table></div></>);
}

function Reports({ onChange }) {
  const [items, setItems] = useState(null); const [error, setError] = useState(null);
  const load = useCallback(() => api('/admin/reports').then((d) => setItems(d.items)).catch(setError), []);
  useEffect(() => { load(); }, [load]);
  const set = async (id, status) => { try { await api(`/admin/reports/${id}`, { method: 'PATCH', body: { status } }); load(); onChange(); } catch (e) { setError(e); } };
  if (!items) return <Spinner />;
  if (!items.length) return <p className="muted">No reports.</p>;
  return (<><ErrorBox error={error} /><ul className="list-cards">{items.map((r) => (
    <li key={r.id} className="card list-card"><div className="grow"><Link to={`/property/${r.property_id}`}><strong>{r.property_title}</strong></Link><div className="small"><b>{REASONS[r.reason] || r.reason}</b>{r.details ? ` ? ${r.details}` : ''}</div><div className="tiny muted">by {r.reporter_name} ? {timeAgo(r.created_at)}</div></div>
    <div className="col gap-sm end"><span className={`badge ${r.status === 'open' ? 'badge-red' : 'badge-grey'}`}>{r.status}</span>{r.status === 'open' ? (<div className="row gap-sm"><button className="btn btn-primary btn-sm" onClick={() => set(r.id, 'resolved')}>Resolve</button><button className="btn btn-ghost btn-sm" onClick={() => set(r.id, 'dismissed')}>Dismiss</button></div>) : <button className="link-btn small" onClick={() => set(r.id, 'open')}>Reopen</button>}</div></li>
  ))}</ul></>);
}

function AuditLogs() {
  const [items, setItems] = useState(null); const [error, setError] = useState(null);
  useEffect(()=>{ api('/admin/audit-logs?limit=100').then(d=>setItems(d.items)).catch(setError); },[]);
  if (!items) return <Spinner />;
  return (<><ErrorBox error={error} /><div className="table-wrap"><table className="table"><thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Target</th><th>Reason</th></tr></thead><tbody>
    {items.map(a => (<tr key={a.id}><td className="tiny">{a.created_at}</td><td className="small">{a.actor_name||'system'}<div className="tiny muted">{a.actor_role}</div></td><td className="small">{a.action}</td><td className="small">{a.target_type} {a.target_id||''}</td><td className="small">{a.reason||''}</td></tr>))}
  </tbody></table></div></>);
}
