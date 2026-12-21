import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { Empty, ErrorBox, Photo, Spinner } from '../components/ui.jsx';
import { timeAgo, toDate } from '../format.js';

export default function Messages() {
  const { id } = useParams();
  const nav = useNavigate();
  const [convs, setConvs] = useState(null);
  const [error, setError] = useState(null);

  const loadConvs = useCallback(() => api('/chat/conversations').then((d) => setConvs(d.items)).catch(setError), []);
  useEffect(() => {
    loadConvs();
    const t = setInterval(loadConvs, 8000);
    return () => clearInterval(t);
  }, [loadConvs]);

  const active = convs?.find((c) => c.id === id);

  return (
    <div className="container page">
      <h1>Messages</h1>
      <ErrorBox error={error} />
      {!convs ? <Spinner /> : convs.length === 0 ? (
        <Empty title="No conversations yet">Open a listing and use “Message owner” to start chatting directly with the owner.</Empty>
      ) : (
        <div className={`chat-layout ${id ? 'has-active' : ''}`}>
          <ul className="conv-list">
            {convs.map((c) => (
              <li key={c.id}>
                <button className={`conv ${c.id === id ? 'active' : ''}`} onClick={() => nav(`/messages/${c.id}`)}>
                  <Photo src={c.property_photo} alt="" className="conv-thumb" />
                  <span className="conv-text">
                    <span className="row between"><strong>{c.other_name}</strong><span className="tiny muted">{timeAgo(c.last_at)}</span></span>
                    <span className="small muted ellipsis">{c.property_title}</span>
                    <span className={`small ellipsis ${c.unread ? 'bold' : ''}`}>{c.last_text || 'No messages yet'}</span>
                  </span>
                  {c.unread > 0 && <span className="count">{c.unread}</span>}
                </button>
              </li>
            ))}
          </ul>
          <div className="chat-pane">
            {active ? <Thread conv={active} onSent={loadConvs} onBack={() => nav('/messages')} /> : (
              <div className="chat-placeholder muted">Choose a conversation</div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Thread({ conv, onSent, onBack }) {
  const [msgs, setMsgs] = useState(null);
  const [text, setText] = useState('');
  const [error, setError] = useState(null);
  const bottom = useRef(null);
  const lastCount = useRef(0);

  const load = useCallback(async () => {
    try {
      const d = await api(`/chat/conversations/${conv.id}/messages`);
      setMsgs(d.items);
      window.dispatchEvent(new Event('rp:messages-read'));
    } catch (err) { setError(err); }
  }, [conv.id]);

  useEffect(() => {
    setMsgs(null);
    lastCount.current = 0;
    load();
    const t = setInterval(load, 4000);
    return () => clearInterval(t);
  }, [load]);

  useEffect(() => {
    if (msgs && msgs.length !== lastCount.current) {
      lastCount.current = msgs.length;
      bottom.current?.scrollIntoView({ block: 'end' });
    }
  }, [msgs]);

  useEffect(() => { if (conv.unread) onSent(); }, [conv.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = async (e) => {
    e.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    try {
      await api(`/chat/conversations/${conv.id}/messages`, { method: 'POST', body: { text: t } });
      await load();
      onSent();
    } catch (err) { setError(err); setText(t); }
  };

  let lastDay = '';
  return (
    <>
      <div className="chat-head">
        <button className="btn btn-ghost btn-sm back-btn" onClick={onBack}>←</button>
        <div>
          <strong>{conv.other_name}</strong>
          <div className="small muted">{conv.my_role === 'tenant' ? 'Owner of ' : 'Interested in '}<Link to={`/property/${conv.property_id}`}>{conv.property_title}</Link></div>
        </div>
      </div>
      <div className="chat-body">
        <ErrorBox error={error} />
        {!msgs ? <Spinner /> : msgs.map((m) => {
          const d = toDate(m.created_at);
          const day = d.toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short' });
          const showDay = day !== lastDay;
          lastDay = day;
          return (
            <div key={m.id}>
              {showDay && <div className="day-sep">{day}</div>}
              <div className={`bubble ${m.mine ? 'mine' : ''}`}>
                {m.text}
                <span className="bubble-time">{d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit' })}{m.mine && (m.read_at ? ' · Seen' : '')}</span>
              </div>
            </div>
          );
        })}
        <div ref={bottom} />
      </div>
      <form className="chat-input" onSubmit={send}>
        <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Type a message" aria-label="Message" />
        <button className="btn btn-primary">Send</button>
      </form>
      <p className="tiny muted chat-tip">Tip: never pay a deposit before visiting the property.</p>
    </>
  );
}
