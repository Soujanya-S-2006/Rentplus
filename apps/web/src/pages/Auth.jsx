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
    setBusy(true);
    setError(null);
    try {
      const data = await api('/auth/login', { method: 'POST', body: creds || { email, password } });
      saveSession(data);
      nav(landingFor(data.user, loc.state?.from), { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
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
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <p className="small center">New here? <Link to="/register">Create an account</Link></p>
        <div className="demo-box">
          <p className="small muted">Sandbox demo accounts — one click to sign in:</p>
          <div className="row gap-sm wrap">
            {DEMO.map((d) => (
              <button key={d.email} className="btn btn-outline btn-sm" disabled={busy} onClick={() => submit(null, { email: d.email, password: d.password })}>{d.label}</button>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export function Register() {
  const nav = useNavigate();
  const [form, setForm] = useState({ name: '', email: '', phone: '', password: '', role: 'tenant' });
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      const data = await api('/auth/register', { method: 'POST', body: form });
      saveSession(data);
      nav(data.user.role === 'owner' ? '/owner' : '/', { replace: true });
    } catch (err) {
      setError(err);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="container page auth-page">
      <div className="card auth-card">
        <h1>Create your account</h1>
        <ErrorBox error={error} />
        <form onSubmit={submit} className="form">
          <div className="role-pick">
            <label className={form.role === 'tenant' ? 'active' : ''}>
              <input type="radio" name="role" value="tenant" checked={form.role === 'tenant'} onChange={set('role')} />
              <strong>I'm looking for a place</strong><span className="small muted">Tenant</span>
            </label>
            <label className={form.role === 'owner' ? 'active' : ''}>
              <input type="radio" name="role" value="owner" checked={form.role === 'owner'} onChange={set('role')} />
              <strong>I want to list a property</strong><span className="small muted">Owner</span>
            </label>
          </div>
          <label>Full name<input value={form.name} onChange={set('name')} required autoComplete="name" /></label>
          <label>Email<input type="email" value={form.email} onChange={set('email')} required autoComplete="email" /></label>
          <label><span>Mobile number <span className="muted">(optional)</span></span><input value={form.phone} onChange={set('phone')} autoComplete="tel" placeholder="+91" /></label>
          <label>Password<input type="password" value={form.password} onChange={set('password')} required minLength={8} autoComplete="new-password" /><span className="hint">At least 8 characters</span></label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating account…' : 'Create account'}</button>
        </form>
        <p className="small center">Already have an account? <Link to="/login">Sign in</Link></p>
      </div>
    </div>
  );
}
