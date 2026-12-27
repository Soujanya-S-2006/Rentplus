import { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, saveSession } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';

const DEMO = [
  { label: 'Tenant', email: 'ananya@tenant.local', password: 'Tenant@123' },
  { label: 'Owner', email: 'rajesh@owner.local', password: 'Owner@123' },
  { label: 'Admin', email: 'admin@rentplus.local', password: 'Admin@123' },
];

function landingFor(user, from) {
  if (from) return from;
  if (user.role === 'admin') return '/admin';
  if (user.role === 'owner') return '/owner';
  return '/';
}

export function Login() {
  const nav = useNavigate();
  const loc = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e, creds) => {
    e?.preventDefault();
    setBusy(true); setError(null);
    try {
      const data = await api('/auth/login', { method: 'POST', body: creds || { email, password } });
      saveSession(data);
      nav(landingFor(data.user, loc.state?.from), { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  return (
    <div className="container page auth-page">
      <div className="card auth-card">
        <h1>Sign in</h1>
        <p className="muted">Welcome back to RentPlus.</p>
        <ErrorBox error={error} />
        <form onSubmit={submit} className="form">
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in?' : 'Sign in'}</button>
        </form>
        <p className="small center"><Link to="/forgot-password">Forgot password?</Link></p>
        <p className="small center">New here? <Link to="/register/tenant">Create tenant account</Link> or <Link to="/register/owner">owner account</Link></p>
        <div className="demo-box">
          <p className="small muted">Sandbox demo accounts ? one click to sign in:</p>
          <div className="row gap-sm wrap">
            {DEMO.map((d) => (
              <button key={d.email} className="btn btn-outline btn-sm" disabled={busy} onClick={() => submit(null, { email: d.email, password: d.password })}>{d.label}</button>
            ))}
          </div>
        </div>
        <p className="tiny muted center">Admin accounts are created by a secure server-side process only.</p>
      </div>
    </div>
  );
}

export function Register({ fixedRole = 'tenant' }) {
  const nav = useNavigate();
  const role = fixedRole === 'owner' ? 'owner' : 'tenant';
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const data = await api('/auth/register', { method: 'POST', body: { ...form, role } });
      saveSession(data);
      setResult(data);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  if (result) {
    return (
      <div className="container page auth-page">
        <div className="card auth-card">
          <h1>Account created</h1>
          <p>Your {role} account is ready. Verify your contact details to improve account security.</p>
          <div className="alert alert-warn small">Sandbox mode: no real SMS/email is sent. {result.verification?.email?.demo_code ? <>Demo email code: <b>{result.verification.email.demo_code}</b></> : null} {result.verification?.mobile?.demo_code ? <> Demo mobile code: <b>{result.verification.mobile.demo_code}</b></> : null}</div>
          <div className="row gap-sm wrap">
            <Link className="btn btn-primary" to="/verify">Verify now</Link>
            <button className="btn btn-outline" onClick={() => nav(role === 'owner' ? '/owner' : '/', { replace: true })}>Continue</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="container page auth-page">
      <div className="card auth-card">
        <h1>{role === 'owner' ? 'Create owner account' : 'Create tenant account'}</h1>
        <p className="muted">{role === 'owner' ? 'List properties after KYC and admin approval.' : 'Find verified, admin-approved rentals.'}</p>
        <ErrorBox error={error} />
        <form onSubmit={submit} className="form">
          <div className="row gap-sm wrap small">
            <Link to="/register/tenant" className={role==='tenant'?'badge badge-teal':'badge badge-grey'}>Tenant</Link>
            <Link to="/register/owner" className={role==='owner'?'badge badge-teal':'badge badge-grey'}>Owner</Link>
          </div>
          <label>Full name<input value={form.name} onChange={set('name')} required autoComplete="name" /></label>
          <label>Email<input type="email" value={form.email} onChange={set('email')} required autoComplete="email" /></label>
          <label><span>Mobile number <span className="muted">(optional)</span></span><input value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="+91" /></label>
          <label>Password<input type="password" value={form.password} onChange={set('password')} required minLength={8} autoComplete="new-password" /><span className="hint">At least 8 characters, include a letter and a number.</span></label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating account?' : 'Create account'}</button>
        </form>
        <p className="small center">Already have an account? <Link to="/login">Sign in</Link></p>
      </div>
    </div>
  );
}

export function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const submit = async (e) => { e.preventDefault(); setError(null); try { setResult(await api('/auth/forgot-password', { method:'POST', body:{ email } })); } catch (err) { setError(err); } };
  return <div className="container page auth-page"><div className="card auth-card"><h1>Reset password</h1><ErrorBox error={error} />
    {result ? <div className="alert alert-success">{result.message} {result.delivery?.demo_reset_token && <><div className="small mt-sm">Sandbox reset token: <code>{result.delivery.demo_reset_token}</code></div><Link className="btn btn-primary btn-sm mt-sm" to={`/reset-password?token=${encodeURIComponent(result.delivery.demo_reset_token)}`}>Use reset token</Link></>}</div>
    : <form className="form" onSubmit={submit}><label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required /></label><button className="btn btn-primary">Generate reset token</button></form>}
    <p className="small center"><Link to="/login">Back to sign in</Link></p></div></div>;
}

export function ResetPassword() {
  const token = new URLSearchParams(window.location.search).get('token') || '';
  const [form, setForm] = useState({ token, password: '' });
  const [msg, setMsg] = useState(null); const [error, setError] = useState(null);
  const submit = async (e) => { e.preventDefault(); setError(null); try { const d = await api('/auth/reset-password', { method:'POST', body:form }); setMsg(d.message); } catch (err) { setError(err); } };
  return <div className="container page auth-page"><div className="card auth-card"><h1>Set new password</h1><ErrorBox error={error} />
    {msg ? <div className="alert alert-success">{msg} <Link to="/login">Sign in</Link></div> : <form className="form" onSubmit={submit}>
      <label>Reset token<input value={form.token} onChange={e=>setForm({...form,token:e.target.value})} required /></label>
      <label>New password<input type="password" value={form.password} onChange={e=>setForm({...form,password:e.target.value})} minLength={8} required /><span className="hint">At least 8 chars, include a letter and number.</span></label>
      <button className="btn btn-primary">Reset password</button></form>}</div></div>;
}

export function VerifyContact() {
  const [channel, setChannel] = useState('email');
  const [destination, setDestination] = useState('');
  const [code, setCode] = useState('');
  const [delivery, setDelivery] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);
  const request = async () => { setError(null); setMsg(null); try { const d = await api('/auth/verify/request',{method:'POST', body:{channel, destination: destination||undefined}}); setDelivery(d.delivery); setMsg(`Code requested for ${d.destination_masked}.`);} catch(err){setError(err);} };
  const confirm = async (e) => { e.preventDefault(); setError(null); try { await api('/auth/verify/confirm',{method:'POST', body:{channel, destination: destination||undefined, code}}); setMsg('Verification confirmed.'); } catch(err){setError(err);} };
  return <div className="container page auth-page"><div className="card auth-card"><h1>Verify contact</h1><p className="muted small">Sandbox mode: codes are generated locally and not sent by real SMS/email.</p><ErrorBox error={error} />{msg && <div className="alert alert-success">{msg}</div>}
    <div className="form">
      <label>Channel<select value={channel} onChange={e=>setChannel(e.target.value)}><option value="email">Email</option><option value="mobile">Mobile</option></select></label>
      <label>Destination (optional, defaults to account value)<input value={destination} onChange={e=>setDestination(e.target.value)} placeholder={channel==='email'?'you@example.com':'+91...'} /></label>
      <button className="btn btn-outline" type="button" onClick={request}>Send sandbox code</button>
      {delivery?.demo_code && <div className="alert alert-warn small">Demo code: <b>{delivery.demo_code}</b></div>}
      <form onSubmit={confirm} className="form"><label>Code<input value={code} onChange={e=>setCode(e.target.value)} required /></label><button className="btn btn-primary">Confirm code</button></form>
    </div></div></div>;
}
