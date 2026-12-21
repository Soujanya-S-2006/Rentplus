import { useState } from 'react';
import { Link } from 'react-router-dom';
import { TYPE_LABELS, priceLine } from '../format.js';

export function Photo({ src, alt, className = '' }) {
  const [failed, setFailed] = useState(false);
  if (!src || failed) {
    return (
      <div className={`photo-fallback ${className}`} role="img" aria-label={alt || 'No photo'}>
        <svg viewBox="0 0 64 64" width="44" height="44" aria-hidden="true"><path d="M10 32 32 13l22 19v19a3 3 0 0 1-3 3H13a3 3 0 0 1-3-3z" fill="currentColor" /></svg>
      </div>
    );
  }
  return <img src={src} alt={alt} className={className} loading="lazy" onError={() => setFailed(true)} />;
}

export function Stars({ value = 0, size = 16, onChange }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <span className={`stars ${onChange ? 'stars-input' : ''}`} aria-label={`${value} out of 5 stars`}>
      {[1, 2, 3, 4, 5].map((n) => {
        const fill = shown >= n ? 1 : shown >= n - 0.5 ? 0.5 : 0;
        const star = (
          <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true">
            <defs>
              <linearGradient id={`sg${n}-${fill}`}>
                <stop offset={`${fill * 100}%`} stopColor="#f59e0b" />
                <stop offset={`${fill * 100}%`} stopColor="#d6d3d1" />
              </linearGradient>
            </defs>
            <path fill={`url(#sg${n}-${fill})`} d="M12 2.5l2.9 6.1 6.6.8-4.9 4.6 1.3 6.6L12 17.3 6.1 20.6l1.3-6.6L2.5 9.4l6.6-.8z" />
          </svg>
        );
        return onChange ? (
          <button key={n} type="button" className="star-btn" onMouseEnter={() => setHover(n)} onMouseLeave={() => setHover(0)}
            onClick={() => onChange(n)} aria-label={`${n} star${n > 1 ? 's' : ''}`}>{star}</button>
        ) : <span key={n}>{star}</span>;
      })}
    </span>
  );
}

export function TrustPill({ trust }) {
  if (!trust) return null;
  return (
    <span className={`trust-pill trust-${trust.level}`} title="RentPlus Trust Score">
      <svg width="13" height="13" viewBox="0 0 24 24" aria-hidden="true"><path fill="currentColor" d="M12 2 4 5v6c0 5 3.4 9.4 8 11 4.6-1.6 8-6 8-11V5z" /></svg>
      Trust {trust.score}
    </span>
  );
}

export function VerifiedBadge({ status }) {
  if (status === 'verified') return <span className="badge badge-green">✓ Verified owner</span>;
  if (status === 'pending') return <span className="badge badge-amber">Verification pending</span>;
  return <span className="badge badge-grey">Not verified</span>;
}

export function PropertyCard({ p }) {
  const price = priceLine(p);
  return (
    <Link to={`/property/${p.id}`} className="card prop-card">
      <div className="prop-card-img">
        <Photo src={p.photos[0]} alt={p.title} />
        <span className="type-chip">{TYPE_LABELS[p.property_type]}</span>
        <TrustPill trust={p.trust} />
      </div>
      <div className="prop-card-body">
        <div className="price"><strong>{price.amount}</strong><span>{price.unit}</span></div>
        <h3>{p.title}</h3>
        <p className="muted small">{p.locality}, {p.city}</p>
        <div className="prop-card-foot">
          {p.rating.count > 0 ? (
            <span className="small"><Stars value={p.rating.average} size={13} /> {p.rating.average.toFixed(1)} ({p.rating.count})</span>
          ) : <span className="small muted">No reviews yet</span>}
          {p.owner?.kyc_status === 'verified' && <span className="small verified-dot">✓ Verified</span>}
        </div>
      </div>
    </Link>
  );
}

export function Spinner({ label = 'Loading…' }) {
  return <div className="spinner-wrap"><span className="spinner" aria-hidden="true" /> {label}</div>;
}

export function ErrorBox({ error }) {
  if (!error) return null;
  return <div className="alert alert-error" role="alert">{String(error.message || error)}</div>;
}

export function Empty({ title, children }) {
  return (
    <div className="empty">
      <h3>{title}</h3>
      {children && <p className="muted">{children}</p>}
    </div>
  );
}
