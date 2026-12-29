import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { GoRocket, GoCode, GoSync } from 'react-icons/go';
import { api } from '../lib/api';
import { appDocument, lockFrames, Records } from '../lib/appRuntime';
import { inlineLocalFiles } from '../lib/workspaceFiles';
import { openSocket } from '../services/socketService';
import { toast } from '../store/toastStore';
import Navbar from '../components/layout/Navbar';
import Button from '../components/ui/Button';
import { PageLoader } from '../components/ui/LoadingSpinner';
import { LinkError } from './PublicPage';

// A group app: /a/<token>. Anyone signed in who has the link can join and use it.
export default function AppPage() {
  const { token } = useParams();
  const [app, setApp] = useState(null);
  const [error, setError] = useState('');

  const load = useCallback(
    () => api(`/api/apps/${encodeURIComponent(token)}`).then(setApp).catch((err) => setError(err.message)),
    [token],
  );
  useEffect(() => {
    setApp(null);
    setError('');
    load();
  }, [load]);

  if (error) return <LinkError message={error} />;
  if (!app) return <PageLoader label="Opening the app…" />;
  if (!app.joined) return <Join app={app} token={token} onJoined={load} />;
  return <RunningApp key={token} app={app} token={token} onRefresh={load} onOff={() => setError('This app is no longer shared')} />;
}

function Join({ app, token, onJoined }) {
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    try {
      await api(`/api/apps/${encodeURIComponent(token)}/join`, { method: 'POST' });
      await onJoined();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
    setBusy(false);
  };
  return (
    <div className="min-h-screen bg-canvas">
      <Navbar />
      <main className="mx-auto flex max-w-md flex-col items-center px-4 pt-20 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-full bg-brand-soft text-brand-fg"><GoRocket size={20} aria-hidden="true" /></span>
        <h1 className="mt-4 text-headline-md text-ink">{app.name}</h1>
        <p className="mt-1 text-body-sm text-ink-muted">Made by {app.owner}</p>
        {app.description && <p className="mt-4 text-body-sm text-ink">{app.description}</p>}
        <p className="mt-4 text-body-sm text-ink-muted">
          You'll join as {app.me.name}. Everyone in this app can see your name and what you add.
        </p>
        <Button size="lg" className="mt-8 w-full max-w-[272px]" loading={busy} onClick={join}>Join</Button>
        <p className="mt-6 text-label-sm text-ink-subtle">
          DevSync hosts this app but didn't make it. Don't enter passwords or card details in it.
        </p>
      </main>
    </div>
  );
}

function RunningApp({ app, token, onRefresh, onOff }) {
  const frame = useRef(null);
  const records = useRef(new Records());
  const live = useRef({ frameReady: false, loaded: false }); // the app gets its data once both are true
  const [online, setOnline] = useState(true);
  const [latest, setLatest] = useState(app.published_at);
  const base = `/api/apps/${encodeURIComponent(token)}/records`;
  const outdated = Date.parse(latest) > Date.parse(app.published_at);

  const doc = useMemo(() => {
    lockFrames(document); // before the app's code exists
    return appDocument(inlineLocalFiles(app.entry, app.files[app.entry], (p) => app.files[p]), app.me);
  }, [app]);

  useEffect(() => {
    const before = document.title;
    document.title = app.name;
    return () => { document.title = before; };
  }, [app.name]);

  useEffect(() => {
    const store = records.current;
    let closed = false;
    let retry;

    // The frame's origin is opaque, so '*' is the only target that reaches it; lockFrames keeps
    // it from becoming anyone else's page
    const post = (message) => frame.current?.contentWindow?.postMessage({ devsync: 'app', ...message }, '*');
    const share = (changed) => {
      if (live.current.frameReady && live.current.loaded) post({ records: store.list(), changed });
    };
    const put = (record) => store.put(record) && share(record.collection);
    const drop = ({ id }) => {
      const record = store.drop(id);
      if (record) share(record.collection);
    };

    // Join the live updates first, then load, so nothing falls between the two
    const socket = openSocket();
    const load = async () => {
      clearTimeout(retry);
      store.startLoad();
      try {
        const rows = await api(base);
        if (closed) return;
        store.finishLoad(rows);
        live.current.loaded = true;
        setOnline(true);
        share();
      } catch (err) {
        if (closed) return;
        if (err.status === 404) return onOff();
        setOnline(false);
        retry = setTimeout(load, 3000);
      }
    };
    socket.on('connect', () => {
      socket.emit('app:join', { token }, (res) => {
        if (closed) return;
        if (res.status === 404) return onOff();
        if (res.published_at) setLatest(res.published_at);
        load();
      });
    });
    const offline = () => !closed && setOnline(false);
    socket.on('disconnect', offline);
    socket.on('connect_error', offline);
    socket.on('app:record', put);
    socket.on('app:removed', drop);
    socket.on('app:published', ({ published_at }) => setLatest(published_at));
    socket.on('app:off', onOff);

    const actions = {
      add: ({ collection, data }) => api(base, { method: 'POST', body: { collection, data } }),
      update: ({ id, data }) => api(`${base}/${encodeURIComponent(id)}`, { method: 'PATCH', body: { data } }),
      remove: ({ id }) => api(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
    };
    const onMessage = async ({ source, data: m }) => {
      if (source !== frame.current?.contentWindow || m?.devsync !== 'app') return;
      if (m.op === 'ready') {
        live.current.frameReady = true;
        return share();
      }
      if (!Object.hasOwn(actions, m.op)) return;
      try {
        const result = await actions[m.op](m.args || {});
        if (closed) return;
        if (m.op === 'remove') drop(result);
        else put(result);
        post({ call: m.call, result });
      } catch (err) {
        const error = err.status ? err.message : "Couldn't save. Check your connection and try again.";
        toast(error, { tone: 'error' }); // shown even if the app forgets to handle it
        post({ call: m.call, error });
      }
    };
    window.addEventListener('message', onMessage);
    return () => {
      closed = true;
      clearTimeout(retry);
      window.removeEventListener('message', onMessage);
      socket.disconnect();
    };
  }, [token]);

  return (
    <div className="flex h-screen flex-col bg-canvas supports-[height:100dvh]:h-[100dvh]">
      <header className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <h1 className="truncate text-label-md text-ink">{app.name}</h1>
        <span className="hidden truncate text-label-sm text-ink-subtle sm:inline">Made by {app.owner}, hosted by DevSync</span>
        <div className="ml-auto flex shrink-0 items-center gap-2">
          {!online && <span role="status" className="badge">Reconnecting…</span>}
          {outdated && (
            <Button size="sm" onClick={onRefresh}><GoSync size={14} /> Update</Button>
          )}
          {/* A full page load, so the frame policy set for this app doesn't follow you */}
          {app.workspaceId && <a href={`/editor/${app.workspaceId}`} className="btn btn-sm btn-secondary"><GoCode size={14} /> Edit</a>}
        </div>
      </header>
      <iframe
        ref={frame}
        key={app.published_at}
        title={app.name}
        srcDoc={doc}
        // No allow-same-origin (can't act as you on DevSync), no popups, no top-level navigation
        sandbox="allow-scripts allow-forms allow-modals"
        className="min-h-0 w-full flex-1 border-0 bg-white"
      />
    </div>
  );
}
