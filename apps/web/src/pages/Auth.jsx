
import { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { api, saveSession } from '../api.js';
import { ErrorBox } from '../components/ui.jsx';

const DEMO = [
  { label: 'Tenant', email: 'ananya@tenant.local', password: 'Tenant@123' },
  { label: 'Owner', email: 'rajesh@owner.local', password: 'Owner@123' },
  { label: 'Admin (MFA)', email: 'admin@rentplus.local', password: 'ubdtcse135', admin: true },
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
  const [mfa, setMfa] = useState(null); // { challengeToken, mfaRequired, mfaEnrollmentRequired }
  const [code, setCode] = useState('');
  const [enroll, setEnroll] = useState(null);
  const [recoveryCodes, setRecoveryCodes] = useState(null);
  const [pendingEmail, setPendingEmail] = useState(null); // email OTP required before login
  const [otpCode, setOtpCode] = useState('');
  const [otpMsg, setOtpMsg] = useState(null);
  const [showAdminEnroll, setShowAdminEnroll] = useState(false);
  const [enrollForm, setEnrollForm] = useState({ name: '', email: '', phone: '', enrollPassword: 'ubdtcse135' });
  const [enrollError, setEnrollError] = useState(null);
  const [enrolling, setEnrolling] = useState(false);

  const submitPassword = async (e, creds) => {
    e?.preventDefault();
    setBusy(true); setError(null); setOtpMsg(null);
    try {
      const data = await api('/auth/login', { method: 'POST', body: creds || { email, password } });
      if (data?.mfaRequired || data?.mfaEnrollmentRequired) {
        setMfa({ ...data, email: (creds || {email}).email });
        if (data.mfaEnrollmentRequired) {
          // begin enrollment automatically
          const enr = await api('/auth/admin/mfa/enroll/begin', { method:'POST', body:{ challengeToken: data.challengeToken } });
          setEnroll(enr);
        }
        return;
      }
      saveSession(data);
      nav(landingFor(data.user, loc.state?.from), { replace: true });
    } catch (err) {
      if (err?.details?.emailVerificationRequired) setPendingEmail((creds || { email }).email || email);
      setError(err);
    } finally { setBusy(false); }
  };

  const resendEmailOtp = async () => {
    setBusy(true); setError(null); setOtpMsg(null);
    try {
      const d = await api('/auth/verify/email/resend', { method: 'POST', body: { email: pendingEmail } });
      const dl = d.delivery || {};
      if (dl.failed) setError(dl.message || 'Email OTP delivery failed. Configure SMTP email credentials and try again.');
      else if (dl.demo_code) setOtpMsg(`Sandbox OTP: ${dl.demo_code}`);
      else setOtpMsg(dl.delivered
        ? `A fresh 6-digit OTP was sent to ${pendingEmail}. Check your inbox and spam folder.`
        : 'A fresh OTP has been sent to your email if the account is unverified.');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const confirmEmailOtp = async (e) => {
    e.preventDefault(); setBusy(true); setError(null); setOtpMsg(null);
    try {
      const d = await api('/auth/verify/email/confirm', { method: 'POST', body: { email: pendingEmail, code: otpCode } });
      if (d.accessToken) {
        saveSession(d);
        nav(landingFor(d.user, loc.state?.from), { replace: true });
        return;
      }
      setPendingEmail(null); setOtpCode(''); setOtpMsg('Email verified. You can now sign in.');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const submitMfa = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const data = await api('/auth/admin/mfa/verify', { method:'POST', body:{ challengeToken: mfa.challengeToken, code, method: code.includes('-') ? 'recovery_code' : 'totp' } });
      saveSession(data);
      nav(landingFor(data.user, loc.state?.from), { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const confirmEnroll = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const data = await api('/auth/admin/mfa/enroll/confirm', { method:'POST', body:{ challengeToken: mfa.challengeToken, code } });
      if (data.recoveryCodes) { setRecoveryCodes(data.recoveryCodes); saveSession(data); return; }
      saveSession(data); nav('/admin', { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const submitAdminEnroll = async (e) => {
    e.preventDefault(); setEnrolling(true); setEnrollError(null);
    try {
      const data = await api('/auth/admin/enroll', { method: 'POST', body: enrollForm });
      if (data.recoveryCodes) setRecoveryCodes(data.recoveryCodes);
      saveSession(data);
      nav('/admin', { replace: true });
    } catch (err) { setEnrollError(err); } finally { setEnrolling(false); }
  };

  if (recoveryCodes) {
    return <div className="container page auth-page"><div className="card auth-card"><h1>Save recovery codes</h1>
      <p className="muted small">MFA is enabled. Save these single-use recovery codes now. They will not be shown again.</p>
      <div className="alert alert-warn"><pre style={{whiteSpace:'pre-wrap'}}>{recoveryCodes.join('\n')}</pre></div>
      <button className="btn btn-primary" onClick={() => nav('/admin', { replace: true })}>Continue to admin dashboard</button>
    </div></div>;
  }

  if (pendingEmail) {
    return <div className="container page auth-page"><div className="card auth-card">
      <h1>Verify your email</h1>
      <p className="muted small">Enter the 6-digit verification OTP sent to <b>{pendingEmail}</b> to verify your email and sign in. Didn't receive it? Use <b>Resend email OTP</b> (and check your spam folder).</p>
      <ErrorBox error={error} />
      {otpMsg && <div className="alert alert-warn small">{otpMsg}</div>}
      <form onSubmit={confirmEmailOtp} className="form">
        <label>Email OTP<input value={otpCode} onChange={e=>setOtpCode(e.target.value)} inputMode="numeric" placeholder="6-digit code" required autoFocus /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Verifying?' : 'Verify OTP & sign in'}</button>
      </form>
      <button type="button" className="btn btn-outline btn-sm mt-sm" disabled={busy} onClick={resendEmailOtp}>Resend email OTP</button>
      <button className="btn btn-ghost btn-sm mt-sm" onClick={()=>{ setPendingEmail(null); setOtpCode(''); setError(null); }}>Back to sign in</button>
    </div></div>;
  }

  if (mfa?.mfaEnrollmentRequired) {
    return <div className="container page auth-page"><div className="card auth-card">
      <h1>Admin MFA Enrollment</h1>
      <p className="muted small">Password verified. Mandatory MFA enrollment is required before admin access.</p>
      <ErrorBox error={error} />
      {enroll ? (
        <div className="form">
          <p className="small">Scan this QR code with Google Authenticator / Microsoft Authenticator, then enter the 6-digit code.</p>
          {enroll.qrDataUrl && <img src={enroll.qrDataUrl} alt="MFA QR code" style={{maxWidth:220, border:'1px solid #ddd', borderRadius:8}} />}
          <details className="small"><summary>Can't scan? Show setup URL</summary><code style={{wordBreak:'break-all'}}>{enroll.otpauthUrl}</code></details>
          {enroll.sandbox_totp_code && (
            <div className="alert alert-warn small">Sandbox localhost code: <b>{enroll.sandbox_totp_code}</b> <button type="button" className="link-btn small" onClick={() => setCode(enroll.sandbox_totp_code)}>Use code</button></div>
          )}
          <form onSubmit={confirmEnroll} className="form">
            <label>Authenticator verification code<input value={code} onChange={e=>setCode(e.target.value)} inputMode="numeric" placeholder="6-digit code" required /></label>
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Verifying?' : 'Enable MFA and continue'}</button>
          </form>
        </div>
      ) : <p>Loading enrollment...</p>}
      <button className="btn btn-ghost btn-sm mt-sm" onClick={()=>{ setMfa(null); setEnroll(null); setCode(''); }}>Back</button>
    </div></div>;
  }

  if (mfa?.mfaRequired) {
    return <div className="container page auth-page"><div className="card auth-card">
      <h1>Admin verification</h1>
      <p className="muted small">Password verified for <b>{mfa.email}</b>. Enter your 6-digit authenticator code (or a recovery code).</p>
      <ErrorBox error={error} />
      {mfa.sandbox_mfa_code && (
        <div className="alert alert-warn small">Sandbox localhost MFA code: <b>{mfa.sandbox_mfa_code}</b> <button type="button" className="link-btn small" onClick={() => setCode(mfa.sandbox_mfa_code)}>Use code</button></div>
      )}
      <form onSubmit={submitMfa} className="form">
        <label>Authenticator / recovery code<input value={code} onChange={e=>setCode(e.target.value)} placeholder="123456 or recovery code" required autoFocus /></label>
        <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Verifying?' : 'Verify and Login'}</button>
      </form>
      <p className="tiny muted center">Protected admin access ? Two-factor authentication</p>
      <button className="btn btn-ghost btn-sm mt-sm" onClick={()=>{ setMfa(null); setCode(''); }}>Back</button>
    </div></div>;
  }

  return (
    <div className="container page auth-page">
      <div className="card auth-card">
        <h1>Sign in</h1>
        <p className="muted">Welcome back to RentPlus.</p>
        <ErrorBox error={error} />
        <form onSubmit={submitPassword} className="form">
          <label>Email<input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" /></label>
          <label>Password<input type="password" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" /></label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Signing in?' : 'Sign in'}</button>
        </form>
        <p className="small center"><Link to="/forgot-password">Forgot password?</Link></p>
        <p className="small center">New here? <Link to="/register/tenant">Create tenant account</Link> or <Link to="/register/owner">owner account</Link></p>
        <div className="demo-box">
          <p className="small muted">Sandbox demo accounts ? one click (admin requires MFA code):</p>
          <div className="row gap-sm wrap">
            {DEMO.map((d) => (
              <button key={d.email} className="btn btn-outline btn-sm" disabled={busy} onClick={() => { setEmail(d.email); setPassword(d.password); submitPassword(null, { email: d.email, password: d.password }); }}>{d.label}</button>
            ))}
          </div>
          <p className="tiny muted mt-sm">Demo admin MFA is seeded in sandbox. Use the TOTP secret shown in API seed logs or recovery codes (demo only).</p>
        </div>
        <div className="mt">
          <button type="button" className="link-btn small center-block" onClick={() => { setShowAdminEnroll(!showAdminEnroll); setEnrollError(null); }}>
            {showAdminEnroll ? 'Hide local admin enrollment' : 'Enroll a new admin (localhost)'}
          </button>
          {showAdminEnroll && (
            <form onSubmit={submitAdminEnroll} className="form card mt-sm">
              <h3 className="mt-0">Local admin enrollment</h3>
              <p className="tiny muted">Available only on localhost in sandbox mode. Enrollment password and the new admin&apos;s password: <b>ubdtcse135</b>.</p>
              <ErrorBox error={enrollError} />
              <label>Name<input value={enrollForm.name} onChange={(e) => setEnrollForm({ ...enrollForm, name: e.target.value })} required /></label>
              <label>Email<input type="email" value={enrollForm.email} onChange={(e) => setEnrollForm({ ...enrollForm, email: e.target.value })} required /></label>
              <label>Mobile<input value={enrollForm.phone} onChange={(e) => setEnrollForm({ ...enrollForm, phone: e.target.value })} placeholder="+91 90000 00000" required /></label>
              <label>Admin enrollment password<input type="password" value={enrollForm.enrollPassword} onChange={(e) => setEnrollForm({ ...enrollForm, enrollPassword: e.target.value })} required /></label>
              <button className="btn btn-primary btn-block" disabled={enrolling}>{enrolling ? 'Enrolling…' : 'Enroll admin'}</button>
            </form>
          )}
        </div>
        <p className="tiny muted center">Admin login requires password + authenticator MFA. Non-demo admins can be enrolled locally with password ubdtcse135.</p>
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
  const [otp, setOtp] = useState('');
  const [otpMsg, setOtpMsg] = useState(null);
  const set = (k) => (e) => setForm({ ...form, [k]: e.target.value });

  const submit = async (e) => {
    e.preventDefault(); setBusy(true); setError(null);
    try {
      const data = await api('/auth/register', { method: 'POST', body: { ...form, role } });
      setResult(data);
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const resendOtp = async () => {
    setBusy(true); setError(null); setOtpMsg(null);
    try {
      const d = await api('/auth/verify/email/resend', { method: 'POST', body: { email: form.email } });
      const dl = d.delivery || {};
      if (dl.failed) setError(dl.message || 'Email OTP delivery failed. Configure SMTP email credentials and try again.');
      else if (dl.demo_code) setOtpMsg(`Sandbox email OTP: ${dl.demo_code}`);
      else setOtpMsg(dl.delivered
        ? `A fresh 6-digit OTP was sent to ${form.email}. Check your inbox and spam folder.`
        : 'A fresh OTP has been sent to your email.');
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  const confirmOtp = async (e) => {
    e.preventDefault(); setBusy(true); setError(null); setOtpMsg(null);
    try {
      const d = await api('/auth/verify/email/confirm', { method: 'POST', body: { email: form.email, code: otp } });
      if (d.accessToken) {
        saveSession(d);
        nav(landingFor(d.user), { replace: true });
        return;
      }
      setOtpMsg('Email verified. You can now sign in.');
      nav('/login', { replace: true });
    } catch (err) { setError(err); } finally { setBusy(false); }
  };

  if (result) {
    return (
      <div className="container page auth-page">
        <div className="card auth-card">
          <h1>Verify your email to continue</h1>
          <p>Your {role} account is created. Verify the 6-digit email OTP before signing in.</p>
          <ErrorBox error={error} />
          {otpMsg && <div className="alert alert-success small">{otpMsg}</div>}
          {(() => {
            const dl = result.verification?.email || {};
            if (dl.delivered) {
              return <div className="alert alert-success small">A 6-digit OTP has been sent to <b>{form.email}</b>. Check your inbox and spam folder.</div>;
            }
            if (dl.failed || !dl.demo_code) {
              return <div className="alert alert-error small">Email OTP could not be sent: {dl.message || 'SMTP email credentials are not configured.'} Fix your email settings and click <b>Resend email OTP</b>.</div>;
            }
            return <div className="alert alert-warn small">Sandbox mode: no real SMS/email is sent. Demo email OTP: <b>{dl.demo_code}</b>
              {dl.demo_token ? <> Demo email link token: <code style={{wordBreak:'break-all'}}>{dl.demo_token}</code></> : null}
              {result.verification?.mobile?.demo_code ? <> Demo mobile OTP: <b>{result.verification.mobile.demo_code}</b></> : null}
            </div>;
          })()}
          <form onSubmit={confirmOtp} className="form">
            <label>6-digit email OTP<input value={otp} onChange={e=>setOtp(e.target.value)} inputMode="numeric" placeholder="123456" required autoFocus /></label>
            <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Verifying?' : 'Verify OTP & sign in'}</button>
          </form>
          <div className="row gap-sm wrap mt-sm">
            <button type="button" className="btn btn-outline btn-sm" disabled={busy} onClick={resendOtp}>Resend email OTP</button>
            <Link className="btn btn-ghost btn-sm" to="/login">Sign in later</Link>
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
          <label>Mobile number <span className="muted">(required)</span><input value={form.phone} onChange={set('phone')} required autoComplete="tel" placeholder="+91 90000 00000" /><span className="hint">Used for verification and account security.</span></label>
          <label>Password<input type="password" value={form.password} onChange={set('password')} required minLength={8} autoComplete="new-password" /><span className="hint">At least 8 characters, include a letter and a number.</span></label>
          <button className="btn btn-primary btn-block" disabled={busy}>{busy ? 'Creating account?' : 'Create account & send email OTP'}</button>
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
    {result ? <div className="alert alert-success">{result.message} {result.delivery?.demo_reset_token && <><div className="small mt-sm">Sandbox reset token: <code style={{wordBreak:'break-all'}}>{result.delivery.demo_reset_token}</code></div><Link className="btn btn-primary btn-sm mt-sm" to={`/reset-password?token=${encodeURIComponent(result.delivery.demo_reset_token)}`}>Use reset token</Link></>}</div>
    : <form className="form" onSubmit={submit}><label>Email<input type="email" value={email} onChange={e=>setEmail(e.target.value)} required /></label><button className="btn btn-primary">Generate reset</button></form>}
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
  const nav = useNavigate();
  const params = new URLSearchParams(window.location.search);
  const [channel, setChannel] = useState(params.get('channel') || 'email');
  const [destination, setDestination] = useState(params.get('email') || '');
  const [code, setCode] = useState(params.get('token') || '');
  const [delivery, setDelivery] = useState(null);
  const [msg, setMsg] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => { if (params.get('token') && params.get('channel') === 'email') { /* allow manual confirm */ } }, []);

  const request = async () => { setError(null); setMsg(null); try {
      const d = channel === 'email'
        ? await api('/auth/verify/email/resend', { method:'POST', body:{ email: destination } })
        : await api('/auth/verify/request', { method:'POST', body:{ channel, destination: destination||undefined } });
      setDelivery(d.delivery);
      if (d.delivery?.failed) setError(d.delivery.message || 'OTP delivery failed. Check your provider credentials.');
      else setMsg(channel === 'email'
        ? (d.delivery?.delivered ? `6-digit OTP sent to ${destination}. Check your inbox and spam folder.` : `Email OTP requested for ${destination}.`)
        : `Verification requested for ${d.destination_masked || destination}.`);
    } catch(err){ setError(err); } };
  const confirm = async (e) => { e.preventDefault(); setError(null); try {
      let d;
      if (channel === 'email') {
        d = await api('/auth/verify/email/confirm', { method:'POST', body:{ email: destination, code } });
      } else {
        d = await api('/auth/verify/confirm',{method:'POST', body:{channel, destination: destination||undefined, code}});
      }
      if (d.accessToken) { saveSession(d); nav(landingFor(d.user), { replace: true }); return; }
      setMsg('Verification confirmed. You can now sign in.');
    } catch(err){ setError(err); } };
  return <div className="container page auth-page"><div className="card auth-card"><h1>Verify contact</h1><p className="muted small">Email and mobile use a 6-digit OTP (email also supports a verification link/token). With SMTP configured the OTP goes to your inbox; in sandbox mode no real email/SMS is sent and the code is shown here.</p><ErrorBox error={error} />{msg && <div className="alert alert-success">{msg}</div>}
    <div className="form">
      <label>Channel<select value={channel} onChange={e=>setChannel(e.target.value)}><option value="email">Email</option><option value="mobile">Mobile</option></select></label>
      <label>Destination<input value={destination} onChange={e=>setDestination(e.target.value)} required placeholder={channel==='email'?'you@example.com':'+91...'} /></label>
      <button className="btn btn-outline" type="button" disabled={!destination} onClick={request}>Send verification</button>
      {delivery?.demo_token && <div className="alert alert-warn small">Demo email token: <code style={{wordBreak:'break-all'}}>{delivery.demo_token}</code></div>}
      {delivery?.demo_code && <div className="alert alert-warn small">Demo OTP: <b>{delivery.demo_code}</b></div>}
      <form onSubmit={confirm} className="form"><label>{channel==='email' ? 'Email OTP code (or verification token)' : 'Mobile OTP code'}<input value={code} onChange={e=>setCode(e.target.value)} required /></label><button className="btn btn-primary">Confirm</button></form>
    </div></div></div>;
}
