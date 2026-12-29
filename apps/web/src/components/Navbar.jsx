import { useEffect, useState } from 'react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { api, logout } from '../api.js';
import { useAuth } from '../auth.jsx';

export default function Navbar() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [unread, setUnread] = useState(0);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!user) { setUnread(0); return undefined; }
    let alive = true;
    const load = () => api('/chat/unread').then((d) => alive && setUnread(d.unread)).catch(() => {});
    load();
    const t = setInterval(() => { if (!document.hidden) load(); }, 30000);
    window.addEventListener('rp:messages-read', load);
    return () => { alive = false; clearInterval(t); window.removeEventListener('rp:messages-read', load); };
  }, [user]);

  const close = () => setOpen(false);

  return (
    <header className="navbar">
      <div className="container nav-inner">
        <Link to="/" className="brand" onClick={close}>
          <img src="/favicon.svg" alt="" width="30" height="30" />
          <span>Rent<b>Plus</b></span>
        </Link>
        <button className="nav-toggle" onClick={() => setOpen(!open)} aria-label="Menu" aria-expanded={open}>☰</button>
        <nav className={`nav-links ${open ? 'open' : ''}`} onClick={close}>
          <NavLink to="/" end>Explore</NavLink>
          {user && <NavLink to="/messages">Messages{unread > 0 && <span className="count">{unread}</span>}</NavLink>}
          {user && <NavLink to="/tours">Tours</NavLink>}
          {(user?.role === 'owner' || user?.role === 'admin') && <NavLink to="/owner">My listings</NavLink>}
          {user?.role === 'admin' && <NavLink to="/admin">Admin</NavLink>}
          {user ? (
            <span className="nav-user">
              <span className="avatar" title={user.email}>{user.name.slice(0, 1).toUpperCase()}</span>
              <button className="btn btn-ghost btn-sm" onClick={() => { logout(); nav('/'); }}>Sign out</button>
            </span>
          ) : (
            <>
              <NavLink to="/login">Sign in</NavLink>
              <Link to="/register" className="btn btn-primary btn-sm">List your property</Link>
            </>
          )}
        </nav>
      </div>
      <div className="sandbox-bar">Sandbox Mode — eKYC and OTP are simulated. Never enter real Aadhaar or PAN numbers.</div>
    </header>
  );
}
