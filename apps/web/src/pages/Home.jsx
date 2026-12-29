import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../api.js';
import { ErrorBox, Empty, PropertyCard, Spinner } from '../components/ui.jsx';
import { MapExplorer } from '../components/MapExplorer.jsx';

const CATEGORIES = [
  { key: '', label: 'All' },
  { key: 'apartment,studio', label: 'Apartments' },
  { key: 'house,villa', label: 'Houses & Villas' },
  { key: 'pg', label: 'PG / Co-Living' },
  { key: 'hostel', label: 'Hostels' },
  { key: 'lease', label: 'Lease' },
];

export default function Home() {
  const [params, setParams] = useSearchParams();
  const [items, setItems] = useState(null);
  const [error, setError] = useState(null);
  const urlQ = params.get('q') || '';
  const [q, setQ] = useState(urlQ);

  const type = params.get('type') || '';
  const isShared = type === 'pg' || type === 'hostel';

  const setParam = (k, v) => {
    setParams((prev) => {
      const next = new URLSearchParams(prev);
      if (v) next.set(k, v); else next.delete(k);
      if (k === 'type') { next.delete('bhk'); next.delete('gender'); }
      return next;
    }, { replace: true });
  };

  // Keep the input in sync with URL changes (Clear filters, back/forward, shared links).
  useEffect(() => { setQ(urlQ); }, [urlQ]);

  // Live search: debounce typing into the URL so results update without a page reload.
  useEffect(() => {
    const trimmed = q.trim();
    if (trimmed === urlQ) return undefined;
    const t = setTimeout(() => setParam('q', trimmed), 300);
    return () => clearTimeout(t);
  }, [q, urlQ]);

  useEffect(() => {
    let alive = true;
    setItems(null);
    setError(null);
    api(`/properties?${params.toString()}`)
      .then((d) => { if (alive) setItems(d.items || []); })
      .catch((e) => { if (alive) setError(e); });
    return () => { alive = false; };
  }, [params]);

  const clearAll = () => { setQ(''); setParams({}, { replace: true }); };
  const hasFilters = [...params.keys()].length > 0;

  return (
    <>
      <section className="hero">
        <div className="container">
          <h1>Rent directly from verified owners.</h1>
          <p>No brokers. Every listing shows a Trust Score, a fair-rent check and recently confirmed availability.</p>
          <form className="search" role="search" onSubmit={(e) => { e.preventDefault(); setParam('q', q.trim()); }}>
            <div className="grow"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search locality, city, property type or amenity (e.g. Indiranagar, apartment, gym)" aria-label="Search listings" /></div>
            {q && <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setQ(''); setParam('q', ''); }} aria-label="Clear search">&times;</button>}
            <button type="submit" className="btn btn-primary">Search</button>
          </form>
        </div>
      </section>

      <div className="container page">
        <div className="tabs" role="tablist">
          {CATEGORIES.map((c) => (
            <button key={c.label} role="tab" aria-selected={type === c.key} className={`tab ${type === c.key ? 'active' : ''}`} onClick={() => setParam('type', c.key)}>
              {c.label}
            </button>
          ))}
        </div>

        <div className="filters">
          <select value={params.get('min') || ''} onChange={(e) => setParam('min', e.target.value)} aria-label="Minimum rent">
            <option value="">Any budget</option>
            <option value="5000">From &#8377;5,000</option>
            <option value="15000">From &#8377;15,000</option>
            <option value="30000">From &#8377;30,000</option>
            <option value="60000">From &#8377;60,000</option>
          </select>
          <select value={params.get('max') || ''} onChange={(e) => setParam('max', e.target.value)} aria-label="Maximum rent">
            <option value="">No maximum</option>
            <option value="10000">Up to &#8377;10,000</option>
            <option value="20000">Up to &#8377;20,000</option>
            <option value="40000">Up to &#8377;40,000</option>
            <option value="75000">Up to &#8377;75,000</option>
          </select>
          {isShared ? (
            <select value={params.get('gender') || ''} onChange={(e) => setParam('gender', e.target.value)} aria-label="For">
              <option value="">For anyone</option>
              <option value="female">For women</option>
              <option value="male">For men</option>
            </select>
          ) : (
            <select value={params.get('bhk') || ''} onChange={(e) => setParam('bhk', e.target.value)} aria-label="Bedrooms">
              <option value="">Any BHK</option>
              <option value="1">1 BHK</option>
              <option value="2">2 BHK</option>
              <option value="3">3 BHK</option>
              <option value="4">4+ BHK</option>
            </select>
          )}
          <select value={params.get('furnishing') || ''} onChange={(e) => setParam('furnishing', e.target.value)} aria-label="Furnishing">
            <option value="">Any furnishing</option>
            <option value="furnished">Furnished</option>
            <option value="semi_furnished">Semi-furnished</option>
            <option value="unfurnished">Unfurnished</option>
          </select>
          <select value={params.get('sort') || ''} onChange={(e) => setParam('sort', e.target.value)} aria-label="Sort">
            <option value="">Newest first</option>
            <option value="trust">Highest trust</option>
            <option value="rating">Best rated</option>
            <option value="rent_asc">Rent: low to high</option>
            <option value="rent_desc">Rent: high to low</option>
          </select>
          {hasFilters && (
            <button className="btn btn-ghost btn-sm" onClick={clearAll}>Clear filters</button>
          )}
        </div>

        {urlQ && (
          <p className="small muted">Showing results for <b>&ldquo;{urlQ}&rdquo;</b> <button type="button" className="btn btn-ghost btn-sm" onClick={() => { setQ(''); setParam('q', ''); }} aria-label="Remove search query">Clear search</button></p>
        )}

        <ErrorBox error={error} />
        {!items && !error && <Spinner label="Finding homes…" />}
        {items && (
          <>
            <p className="muted small results-count">{items.length} listing{items.length === 1 ? '' : 's'} found</p>
            {items.length === 0 ? (
              <Empty title={urlQ ? `No listings match “${urlQ}”` : 'No listings match'}>
                Try a different locality, property type or amenity, or remove some filters.{' '}
                {hasFilters && <button className="btn btn-ghost btn-sm" onClick={clearAll}>Clear filters</button>}
              </Empty>
            ) : (
              <div className="grid">{items.map((p) => <PropertyCard key={p.id} p={p} />)}</div>
            )}
            <MapExplorer items={items} query={urlQ} />
          </>
        )}
      </div>
    </>
  );
}
