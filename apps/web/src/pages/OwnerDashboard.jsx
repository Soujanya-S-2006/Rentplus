import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, updateStoredUser } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Empty, ErrorBox, Photo, Spinner, TrustPill, VerifiedBadge } from '../components/ui.jsx';
import { TYPE_LABELS, priceLine, timeAgo } from '../format.js';

export default function OwnerDashboard() {
  const { user } = useAuth();
  const [items, setItems] = useState(null);
  const [kyc, setKyc] = useState(null);
  const [error, setError] = useState(null);

  const load = useCallback(() => api('/properties/mine').then((d) => setItems(d.items)).catch(setError), []);
  const loadKyc = useCallback(() => { if (user?.role === 'owner') api('/owner/me/kyc').then((d)=>setKyc(d.kyc)).catch(()=>{}); }, [user]);
  useEffect(() => { load(); loadKyc(); api('/auth/me').then((d) => updateStoredUser(d.user)).catch(() => {}); }, [load, loadKyc]);

  const act = async (fn) => { setError(null); try { await fn(); await load(); } catch (e) { setError(e); } };
  const confirm = (p) => act(() => api(`/properties/${p.id}/confirm-availability`, { method: 'POST' }));
  const setStatus = (p, status) => act(() => api(`/properties/${p.id}`, { method: 'PATCH', body: { status } }));
  const remove = (p) => { if (window.confirm(`Delete "${p.title}"? This cannot be undone.`)) act(() => api(`/properties/${p.id}`, { method: 'DELETE' })); };

  const stale = items?.filter((p) => p.status === 'active' && p.availability.state !== 'fresh').length || 0;

  return (
    <div className="container page">
      <div className="row between wrap gap">
        <div>
          <h1>Owner dashboard</h1>
          <p className="muted">Hello {user.name.split(' ')[0]} ? manage KYC, property verification, and listings.</p>
        </div>
        <Link to="/owner/new" className="btn btn-primary">+ Add a listing</Link>
      </div>

      {user.role === 'owner' && <KycCard user={user} kyc={kyc} onSaved={() => { loadKyc(); api('/auth/me').then((d)=>updateStoredUser(d.user)); }} />}
      <ErrorBox error={error} />
      {stale > 0 && <div className="alert alert-warn">{stale} active listing{stale > 1 ? 's need' : ' needs'} an availability confirmation.</div>}

      {!items ? <Spinner /> : items.length === 0 ? (
        <Empty title="You haven't listed anything yet">Complete KYC, then submit a property for admin verification.</Empty>
      ) : (
        <ul className="list-cards">
          {items.map((p) => (
            <li key={p.id} className="card owner-row">
              <Photo src={p.photos[0]} alt="" className="owner-thumb" />
              <div className="grow">
                <div className="row gap-sm wrap">
                  <Link to={`/property/${p.id}`}><strong>{p.title}</strong></Link>
                  <span className="badge badge-teal">{TYPE_LABELS[p.property_type]}</span>
                  <span className={`badge ${p.verification_status==='APPROVED'?'badge-green':p.verification_status==='PENDING_VERIFICATION'||p.verification_status==='UNDER_REVIEW'?'badge-amber':p.verification_status==='REJECTED'?'badge-red':'badge-grey'}`}>{(p.verification_status||'DRAFT').replaceAll('_',' ')}</span>
                  {p.status !== 'active' && <span className="badge badge-grey">Listing: {p.status}</span>}
                </div>
                <div className="small muted">{p.locality} ? {priceLine(p).amount}{priceLine(p).unit} ? listed {timeAgo(p.created_at)}</div>
                {p.verification_reason && <div className="small danger-text">Reason: {p.verification_reason}</div>}
                <div className="row gap-sm wrap mt-sm">
                  <TrustPill trust={p.trust} />
                  <span className={`badge ${p.availability.state === 'fresh' ? 'badge-green' : p.availability.state === 'grace' ? 'badge-amber' : 'badge-red'}`}>{p.availability.label}</span>
                </div>
              </div>
              <div className="owner-actions">
                <button className="btn btn-primary btn-sm" onClick={() => confirm(p)} disabled={p.verification_status!=='APPROVED'}>Confirm available</button>
                <Link className="btn btn-outline btn-sm" to={`/owner/edit/${p.id}`}>Edit / resubmit</Link>
                {p.status === 'active' ? <button className="btn btn-ghost btn-sm" onClick={() => setStatus(p, 'hidden')}>Hide</button> : <button className="btn btn-ghost btn-sm" onClick={() => setStatus(p, 'active')} disabled={p.verification_status!=='APPROVED'}>Make active</button>}
                <button className="btn btn-ghost btn-sm" onClick={() => setStatus(p, 'rented')} disabled={p.verification_status!=='APPROVED'}>Mark rented</button>
                <button className="btn btn-ghost btn-sm danger-text" onClick={() => remove(p)}>Delete</button>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function KycCard({ user, kyc, onSaved }) {
  const [form, setForm] = useState({ full_legal_name:'', address:'', contact_phone:'', contact_email:'', identity_doc_type:'', address_doc_type:'', ownership_doc_type:'', consent:false });
  const [files, setFiles] = useState([]);
  const [error, setError] = useState(null); const [busy, setBusy] = useState(false);
  useEffect(() => { if (kyc) setForm(f => ({...f, full_legal_name: kyc.full_legal_name||user.name||'', address: kyc.address||'', contact_phone: kyc.contact_phone||user.phone||'', contact_email: kyc.contact_email||user.email||'', identity_doc_type: kyc.identity_doc_type||'', address_doc_type: kyc.address_doc_type||'', ownership_doc_type: kyc.ownership_doc_type||'' })); }, [kyc, user]);
  const set = (k)=>(e)=>setForm({...form,[k]: e.target.type==='checkbox'?e.target.checked:e.target.value});
  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const fd = new FormData();
      Object.entries(form).forEach(([k,v])=>fd.append(k, String(v)));
      for (const f of files) fd.append('documents', f);
      await api('/owner/me/kyc', { method: 'POST', formData: fd });
      onSaved();
    } catch (e2) { setError(e2); } finally { setBusy(false); }
  };

  const status = kyc?.status || (user.kyc_status === 'verified' ? 'VERIFIED' : user.kyc_status === 'pending' ? 'PENDING' : 'NOT_SUBMITTED');
  return (
    <div className="card kyc-card">
      <div className="row gap-sm wrap"><h3>Owner KYC verification</h3><VerifiedBadge status={user.kyc_status} /><span className="badge badge-grey">{status.replaceAll('_',' ')}</span></div>
      <p className="small muted">Sandbox/manual review only. Do <b>not</b> upload real Aadhaar/PAN numbers. Upload masked identity/address/ownership proof documents for admin review.</p>
      {kyc?.rejection_reason && <div className="alert alert-error">Reason: {kyc.rejection_reason}</div>}
      {status !== 'VERIFIED' && (
        <form className="form" onSubmit={submit}>
          <ErrorBox error={error} />
          <div className="two">
            <label>Full legal name<input value={form.full_legal_name} onChange={set('full_legal_name')} required /></label>
            <label>Contact phone<input value={form.contact_phone} onChange={set('contact_phone')} /></label>
            <label>Contact email<input type="email" value={form.contact_email} onChange={set('contact_email')} /></label>
            <label>Identity doc type<input value={form.identity_doc_type} onChange={set('identity_doc_type')} placeholder="e.g. Driving licence (masked)" /></label>
            <label>Address doc type<input value={form.address_doc_type} onChange={set('address_doc_type')} placeholder="e.g. Utility bill (masked)" /></label>
            <label>Ownership/authorization doc type<input value={form.ownership_doc_type} onChange={set('ownership_doc_type')} placeholder="Property tax receipt / rental authorization" /></label>
          </div>
          <label>Address<textarea rows={2} value={form.address} onChange={set('address')} required /></label>
          <label>Documents (PDF/JPG/PNG/WEBP, max 5)<input type="file" multiple accept=".pdf,image/jpeg,image/png,image/webp" onChange={e=>setFiles(Array.from(e.target.files||[]))} /></label>
          <label className="check small"><input type="checkbox" checked={form.consent} onChange={set('consent')} /> I consent to RentPlus processing my submitted details for manual owner verification (DPDP Act 2023). I will not submit real Aadhaar/PAN numbers in demo mode.</label>
          <button className="btn btn-primary btn-sm" disabled={busy || !form.consent}>{busy ? 'Submitting?' : (status==='REJECTED'||status==='RESUBMISSION_REQUIRED' ? 'Resubmit KYC' : 'Submit KYC for review')}</button>
        </form>
      )}
      {kyc?.documents?.length > 0 && <div className="small mt-sm"><b>Submitted documents:</b> {kyc.documents.map(d => <span key={d.id} className="badge badge-grey" style={{marginRight:6}}>{d.doc_type}: {d.original_name}</span>)}</div>}
      {kyc?.history?.length > 0 && <details className="small mt-sm"><summary>Verification history</summary><ul>{kyc.history.map(h=><li key={h.id}>{h.created_at} ? {h.action} {h.from_status||''} ? {h.to_status||''} {h.reason?`(${h.reason})`:''} {h.actor_name?`by ${h.actor_name}`:''}</li>)}</ul></details>}
    </div>
  );
}
