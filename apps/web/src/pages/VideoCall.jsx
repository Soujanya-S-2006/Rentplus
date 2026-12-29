import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api } from '../api.js';
import { useAuth } from '../auth.jsx';
import { ErrorBox, Spinner } from '../components/ui.jsx';

const RTC_CONFIG = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };

// Private in-portal video call (WebRTC + RentPlus signaling). No phone numbers,
// external meeting links, or personal contact details are ever exchanged.
export default function VideoCall() {
  const { id } = useParams();
  const { user } = useAuth();
  const nav = useNavigate();
  const localVideo = useRef(null);
  const remoteVideo = useRef(null);
  const pcRef = useRef(null);
  const streamRef = useRef(null);
  const cursorRef = useRef(0);
  const pendingIce = useRef([]);
  const startedRef = useRef(false);

  const [room, setRoom] = useState(null);
  const [status, setStatus] = useState('Connecting…');
  const [error, setError] = useState(null);
  const [muted, setMuted] = useState(false);
  const [cameraOff, setCameraOff] = useState(false);
  const [ended, setEnded] = useState(false);

  const signal = useCallback((type, payload = {}) => api(`/calls/${id}/signal`, { method: 'POST', body: { type, payload } }), [id]);

  const createPeer = useCallback(async () => {
    if (pcRef.current) return pcRef.current;
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;
    for (const track of streamRef.current.getTracks()) pc.addTrack(track, streamRef.current);
    pc.onicecandidate = (e) => { if (e.candidate) signal('ice', { candidate: e.candidate.toJSON() }).catch(() => {}); };
    pc.ontrack = (e) => {
      if (remoteVideo.current) { remoteVideo.current.srcObject = e.streams[0]; setStatus('Connected'); }
    };
    pc.onconnectionstatechange = () => {
      const s = pc.connectionState;
      if (s === 'connected') setStatus('Connected');
      else if (s === 'disconnected' || s === 'failed') setStatus('Connection lost — waiting for the other person');
    };
    for (const c of pendingIce.current) {
      try { await pc.addIceCandidate(c); } catch { /* ignore stale candidates */ }
    }
    pendingIce.current = [];
    return pc;
  }, [signal]);

  const cleanup = useCallback(() => {
    try { streamRef.current?.getTracks().forEach((t) => t.stop()); } catch { /* ignore */ }
    try { pcRef.current?.close(); } catch { /* ignore */ }
    streamRef.current = null;
    pcRef.current = null;
  }, []);

  const endCall = useCallback(async () => {
    setEnded(true);
    setStatus('Call ended');
    cleanup();
    try { await api(`/calls/${id}/end`, { method: 'POST' }); } catch { /* ignore */ }
  }, [cleanup, id]);

  useEffect(() => {
    let alive = true;
    let timer = null;

    const start = async () => {
      try {
        const r = await api(`/calls/${id}`);
        if (!alive) return;
        setRoom(r);
        if (r.status !== 'active') { setEnded(true); setStatus('This video call has ended'); return; }
        if (!navigator.mediaDevices?.getUserMedia) throw new Error('This browser does not support camera/microphone access.');
        const stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }
        streamRef.current = stream;
        if (localVideo.current) localVideo.current.srcObject = stream;
        await signal('join', {});
        startedRef.current = true;
        setStatus('Waiting for the other person to join…');

        timer = setInterval(async () => {
          if (!alive || document.hidden) return;
          try {
            const d = await api(`/calls/${id}/signals?since=${cursorRef.current}`);
            if (!alive) return;
            for (const s of d.items || []) {
              cursorRef.current = Math.max(cursorRef.current, s.id);
              if (s.type === 'leave') {
                setStatus('The other person left the call');
                cleanup();
                continue;
              }
              if (s.type === 'join' && r.created_by === user?.id && !pcRef.current) {
                const pc = await createPeer();
                const offer = await pc.createOffer();
                await pc.setLocalDescription(offer);
                await signal('offer', { sdp: pc.localDescription.toJSON() });
                setStatus('Ringing…');
              } else if (s.type === 'offer') {
                const pc = await createPeer();
                await pc.setRemoteDescription(new RTCSessionDescription(s.payload.sdp));
                const answer = await pc.createAnswer();
                await pc.setLocalDescription(answer);
                await signal('answer', { sdp: pc.localDescription.toJSON() });
                setStatus('Connecting…');
              } else if (s.type === 'answer' && pcRef.current) {
                if (pcRef.current.signalingState !== 'stable') await pcRef.current.setRemoteDescription(new RTCSessionDescription(s.payload.sdp));
              } else if (s.type === 'ice') {
                const cand = s.payload?.candidate;
                if (!cand) continue;
                if (pcRef.current?.remoteDescription) {
                  try { await pcRef.current.addIceCandidate(cand); } catch { /* ignore */ }
                } else pendingIce.current.push(cand);
              }
            }
          } catch { /* keep polling */ }
        }, 1500);
      } catch (e) {
        if (alive) setError(e);
      }
    };
    start();
    return () => { alive = false; clearInterval(timer); cleanup(); };
  }, [id, signal, createPeer, cleanup, user?.id]);

  const toggleMute = () => {
    const next = !muted;
    streamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
    setMuted(next);
  };
  const toggleCamera = () => {
    const next = !cameraOff;
    streamRef.current?.getVideoTracks().forEach((t) => { t.enabled = !next; });
    setCameraOff(next);
  };

  if (error) return <div className="container page narrow"><ErrorBox error={error} /><Link to="/messages">&larr; Back to messages</Link></div>;
  if (!room) return <div className="container page"><Spinner label="Opening video call…" /></div>;

  return (
    <div className="container page narrow">
      <div className="row between wrap gap-sm">
        <h1>In-portal video call</h1>
        <Link to="/messages" className="btn btn-ghost btn-sm" onClick={() => !ended && endCall()}>Back to messages</Link>
      </div>
      <p className="small muted">{status} · Signed in as {user?.role === 'owner' ? 'Property owner' : 'Tenant'}. Camera and audio stay inside RentPlus.</p>
      <ErrorBox error={error} />
      <div className="video-call-grid">
        <div className="video-tile">
          <video ref={localVideo} autoPlay playsInline muted />
          <span className="video-label">You{muted ? ' (muted)' : ''}{cameraOff ? ' (camera off)' : ''}</span>
        </div>
        <div className="video-tile">
          <video ref={remoteVideo} autoPlay playsInline />
          <span className="video-label">{user?.role === 'owner' ? 'Tenant' : 'Property owner'}</span>
        </div>
      </div>
      <div className="row gap-sm wrap center mt">
        <button className="btn btn-outline" onClick={toggleMute}>{muted ? 'Unmute' : 'Mute'}</button>
        <button className="btn btn-outline" onClick={toggleCamera}>{cameraOff ? 'Turn camera on' : 'Turn camera off'}</button>
        <button className="btn btn-danger" disabled={ended} onClick={endCall}>End call</button>
      </div>
      <p className="tiny muted center mt-sm">Privacy: no phone number, email or outside meeting link is shared. Use this in-portal call for your video tour.</p>
      {ended && <div className="alert alert-success mt"><Link to="/messages">Return to messages</Link></div>}
    </div>
  );
}
