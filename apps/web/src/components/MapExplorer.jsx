import { useState } from 'react';
import { MAP_CATEGORIES, directionsLink, googleMapsSearchUrl, mapEmbedForListings, mapsApiKey, mapsLink } from '../format.js';

// Interactive Google Maps explorer for the currently visible search results,
// plus quick Google Maps searches for each RentPlus property category.
export function MapExplorer({ items = [], query = '' }) {
  const [selectedId, setSelectedId] = useState(null);
  const [show, setShow] = useState(true);

  const selected = items.find((p) => p.id === selectedId) || items[0] || null;
  const embed = mapEmbedForListings(items, selected);
  const searchLabel = query
    ? `${query} rentals in Bengaluru`
    : 'Houses, apartments, PGs, hostels and lease properties in Bengaluru';

  return (
    <section className="section map-explorer" aria-label="Google Maps explorer">
      <div className="row between wrap gap-sm">
        <div>
          <h2 className="mt-0">Explore on Google Maps</h2>
          <p className="muted small mt-0">See where the listings are — houses, apartments, villas, PGs, co-living, hostels and lease properties.</p>
        </div>
        <button className="btn btn-ghost btn-sm" onClick={() => setShow(!show)}>{show ? 'Hide map' : 'Show map'}</button>
      </div>

      <div className="row gap-sm wrap mt-sm">
        {MAP_CATEGORIES.map((c) => (
          <a key={c.label} className="chip-link"
            href={googleMapsSearchUrl(c.query)} target="_blank" rel="noreferrer">
            {c.label} on Maps ↗
          </a>
        ))}
      </div>

      {show && embed && (
        <div className="map-explorer-grid mt">
          <div className="map-wrap map-wrap-tall">
            <iframe title="Google Maps — RentPlus listings" src={embed} loading="lazy"
              referrerPolicy="no-referrer-when-downgrade" />
          </div>
          <div className="map-side card">
            <h3 className="mt-0">{items.length} place{items.length === 1 ? '' : 's'} on the map</h3>
            <p className="tiny muted">Select a listing to focus its location, or open the whole search in Google Maps.</p>
            <div className="map-pin-list">
              {items.slice(0, 12).map((p) => (
                <button key={p.id} className={`map-pin ${selected?.id === p.id ? 'active' : ''}`}
                  onClick={() => setSelectedId(p.id)} type="button">
                  <span className="map-pin-dot" aria-hidden="true" />
                  <span className="map-pin-text"><strong>{p.locality}</strong><small>{p.title}</small></span>
                </button>
              ))}
            </div>
            {selected && (
              <div className="row gap-sm wrap mt-sm">
                <a className="btn btn-outline btn-sm" href={mapsLink(selected)} target="_blank" rel="noreferrer">Open selected on Maps ↗</a>
                <a className="btn btn-outline btn-sm" href={directionsLink(selected)} target="_blank" rel="noreferrer">Directions ↗</a>
              </div>
            )}
            <a className="btn btn-primary btn-block mt-sm" href={googleMapsSearchUrl(searchLabel)} target="_blank" rel="noreferrer">
              Search all results in Google Maps ↗
            </a>
            <p className="tiny muted mt-sm">
              {mapsApiKey()
                ? 'All matching listings are shown as pins on one Google map.'
                : 'Tip: set VITE_GOOGLE_MAPS_API_KEY in .env to show every matching listing as a pin on one map.'}
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
