import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { Empty, ErrorBox, Spinner } from '../components/ui.jsx';
import { dateTime } from '../format.js';

const STATUS = { pending: 'badge-amber', confirmed: 'badge-green', declined: 'badge-grey' };

export default function Tours() {
  const { user } = useAuth();
  const nav = useNavigate();
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const load = useCallback(() => api('/tours').then(setData).catch(setError), []);
  useEffect(() => { load(); }, [load]);

  const joinVideoCall = async (tourId) => {
    try {
      const room = await api('/calls', { method: 'POST', body: { tour_id: tourId } });
      nav(`/call/${room.id}`);
    } catch (e) { setError(e); }
  };

  const update = async (id, status) => {
    try { await api(`/tours/${id}`, { method: 'PATCH', body: { status } }); load(); } catch (e) { setError(e); }
  };

  const showIncoming = user.role !== 'tenant';

  return (
    <div className="container page narrow">
      <h1>House tours</h1>
      <ErrorBox error={error} />
      {!data ? <Spinner /> : (
        <>
          {showIncoming && (
            <section className="section">
              <h2>Tour requests for your listings</h2>
              {data.incoming.length === 0 ? <p className="muted">No tour requests yet.</p> : (
                <ul className="list-cards">
                  {data.incoming.map((t) => (
                    <li key={t.id} className="card list-card">
                      <div className="grow">
                        <Link to={`/property/${t.property_id}`}><strong>{t.property_title}</strong></Link>
                        <div className="small">{t.mode === 'video' ? '🎥 Video call' : '🏠 In person'} · {dateTime(t.scheduled_at)}</div>
                        <div className="small muted">Requested by {t.tenant_name}</div>
                        {t.note && <div className="small">“{t.note}”</div>}
                      </div>
                      <div className="col gap-sm end">
                        <span className={`badge ${STATUS[t.status]}`}>{t.status}</span>
                        {t.status === 'pending' && (
                          <div className="row gap-sm">
                            <button className="btn btn-primary btn-sm" onClick={() => update(t.id, 'confirmed')}>Confirm</button>
                            <button className="btn btn-ghost btn-sm" onClick={() => update(t.id, 'declined')}>Decline</button>
                          </div>
                        )}
                        {t.mode === 'video' && t.status === 'confirmed' && (
                          <button className="btn btn-outline btn-sm" onClick={() => joinVideoCall(t.id)}>Join video call</button>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          )}
          <section className="section">
            <h2>Tours you requested</h2>
            {data.requested.length === 0 ? (
              <Empty title="No tours booked">Open a listing and use “Schedule a tour” to visit in person or on a video call.</Empty>
            ) : (
              <ul className="list-cards">
                {data.requested.map((t) => (
                  <li key={t.id} className="card list-card">
                    <div className="grow">
                      <Link to={`/property/${t.property_id}`}><strong>{t.property_title}</strong></Link>
                      <div className="small">{t.mode === 'video' ? '🎥 Video call' : '🏠 In person'} · {dateTime(t.scheduled_at)}</div>
                      <div className="small muted">With {t.owner_name} · {t.property_locality}</div>
                    </div>
                    <div className="col gap-sm end">
                      <span className={`badge ${STATUS[t.status]}`}>{t.status}</span>
                      {t.mode === 'video' && t.status === 'confirmed' && (
                        <button className="btn btn-outline btn-sm" onClick={() => joinVideoCall(t.id)}>Join video call</button>
                      )}
                      {t.status !== 'declined' && <button className="link-btn small" onClick={() => update(t.id, 'declined')}>Cancel</button>}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </div>
  );
}
