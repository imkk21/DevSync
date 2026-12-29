import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useParams } from 'react-router-dom';
import { GoBell, GoBellSlash, GoCode, GoDuplicate, GoHome, GoReport, GoRocket, GoShareAndroid, GoSignOut, GoSync, GoX } from 'react-icons/go';
import { api } from '../lib/api';
import { appDocument, lockFrames, Records } from '../lib/appRuntime';
import { inlineLocalFiles } from '../lib/workspaceFiles';
import { icsFor } from '../lib/calendar';
import { saveAs, shareLink } from '../lib/browser';
import { pushOn, pushSupported } from '../lib/push';
import { openSocket } from '../services/socketService';
import { toast } from '../store/toastStore';
import useThemeStore from '../store/themeStore';
import Navbar from '../components/layout/Navbar';
import Button from '../components/ui/Button';
import ConfirmDialog from '../components/ui/ConfirmDialog';
import DropdownMenu from '../components/ui/DropdownMenu';
import Modal from '../components/ui/Modal';
import QrCode from '../components/ui/QrCode';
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
  return <RunningApp key={token} app={app} token={token} onRefresh={load} onOff={(message) => setError(message || 'This app is no longer shared')} />;
}

function ReportModal({ isOpen, onClose, token }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      await api(`/api/apps/${encodeURIComponent(token)}/report`, { method: 'POST', body: { reason } });
      toast("Thanks. DevSync's team will look at it.", { tone: 'success' });
      setReason('');
      onClose();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
    setBusy(false);
  };
  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Report this app"
      description="For apps that are harmful, misleading or ask for things they shouldn't. The people who run it won't see who reported it."
      footer={<><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" form="report-form" loading={busy}>Send report</Button></>}
    >
      <form id="report-form" onSubmit={submit}>
        <label className="block">
          <span className="text-label-md text-ink">What's wrong with it?</span>
          <textarea value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={1000} className="input input-multiline mt-1.5" />
        </label>
      </form>
    </Modal>
  );
}

function Join({ app, token, onJoined }) {
  const [busy, setBusy] = useState(false);
  const [reporting, setReporting] = useState(false);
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
          DevSync hosts this app but didn't make it. Don't enter passwords or card details in it.{' '}
          <button type="button" onClick={() => setReporting(true)} className="underline hover:text-ink">Report it</button>
        </p>
        <ReportModal isOpen={reporting} onClose={() => setReporting(false)} token={token} />
      </main>
    </div>
  );
}

// Offered once on this device, for apps that send reminders
const ASKED = 'devsync:app-notifications-asked';
function useNotificationOffer(files) {
  const [show, setShow] = useState(() => {
    try {
      return pushSupported() && Notification.permission === 'default' && !localStorage.getItem(ASKED)
        && Object.values(files).some((code) => /\bremind\b/.test(code));
    } catch {
      return false; // storage is blocked: we couldn't remember a "no"
    }
  });
  return [show, () => {
    localStorage.setItem(ASKED, '1');
    setShow(false);
  }];
}

async function turnOnNotifications() {
  try {
    await pushOn();
    toast("You'll get notifications on this device.", { tone: 'success' });
  } catch (err) {
    toast(err.message, { tone: 'error' });
  }
}

// The app asks to put something in the person's own calendar. They decide, on a DevSync button.
function offerCalendar({ title, at, minutes, place } = {}) {
  const start = new Date(at);
  if (typeof title !== 'string' || !title.trim() || Number.isNaN(start.getTime())) {
    throw Object.assign(new Error('A calendar entry needs a title and a time'), { status: 400 });
  }
  const length = Number(minutes) > 0 && Number(minutes) <= 10080 ? Number(minutes) : 60;
  const event = {
    id: crypto.randomUUID(),
    title: title.trim().slice(0, 200),
    place: typeof place === 'string' ? place.slice(0, 200) : '',
    starts_at: start.toISOString(),
    ends_at: new Date(start.getTime() + length * 60_000).toISOString(),
  };
  toast(`Add “${event.title}” to your calendar?`, {
    duration: 15000,
    action: { label: 'Add', onClick: () => saveAs(`${event.title}.ics`, icsFor(event, window.location.href), 'text/calendar') },
  });
  return null;
}

function AppMenu({ app, token }) {
  const [muted, setMuted] = useState(app.muted);
  const [open, setOpen] = useState(null); // 'share' | 'report' | 'leave' | 'copy'
  const [busy, setBusy] = useState(false);
  const base = `/api/apps/${encodeURIComponent(token)}`;
  const link = `${window.location.origin}/a/${token}`;
  const close = () => setOpen(null);
  const run = async (action) => {
    setBusy(true);
    try {
      await action();
    } catch (err) {
      toast(err.message, { tone: 'error' });
    }
    setBusy(false);
  };
  const toggleMuted = () => run(async () => {
    setMuted((await api(`${base}/me`, { method: 'PATCH', body: { muted: !muted } })).muted);
    toast(muted ? `You'll hear from ${app.name} again.` : `No more notifications from ${app.name}.`);
  });
  const askPush = pushSupported() && Notification.permission !== 'granted';

  return (
    <>
      <DropdownMenu
        label="App menu"
        buttonClassName="h-8 w-8"
        items={[
          { label: 'Share', icon: GoShareAndroid, onSelect: () => setOpen('share') },
          { label: 'Notify this device', icon: GoBell, hidden: muted || !askPush, onSelect: turnOnNotifications },
          { label: muted ? 'Turn notifications on' : 'Mute notifications', icon: muted ? GoBell : GoBellSlash, onSelect: toggleMuted },
          { label: 'Copy for my group', icon: GoDuplicate, hidden: !app.copyable, onSelect: () => setOpen('copy') },
          'divider',
          // Full page loads from here on: the frame policy set for this app shouldn't follow you
          { label: 'DevSync home', icon: GoHome, onSelect: () => window.location.assign('/dashboard') },
          { label: 'Report', icon: GoReport, onSelect: () => setOpen('report') },
          { label: 'Leave', icon: GoSignOut, danger: true, hidden: !!app.workspaceId, onSelect: () => setOpen('leave') },
        ]}
      />
      <Modal isOpen={open === 'share'} onClose={close} title={`Share ${app.name}`} size="sm" description="Anyone signed in to DevSync who has the link can join.">
        <QrCode text={link} name={app.name} />
        <Button className="mt-5 w-full" onClick={() => shareLink(app.name, link)}><GoShareAndroid size={16} /> Share link</Button>
      </Modal>
      <Modal
        isOpen={open === 'copy'}
        onClose={close}
        title="Get this for your group"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={close}>Cancel</Button>
            <Button
              loading={busy}
              onClick={() => run(async () => {
                const { id } = await api(`${base}/copy`, { method: 'POST' });
                window.location.assign(`/editor/${id}`);
              })}
            >
              Make my copy
            </Button>
          </>
        }
      >
        <p className="text-body-sm text-ink-muted">You get a new workspace with this app's code and none of its data. Change what you like, then publish it at your own link.</p>
      </Modal>
      <ConfirmDialog
        isOpen={open === 'leave'}
        onClose={close}
        title={`Leave ${app.name}?`}
        confirmLabel="Leave"
        loading={busy}
        onConfirm={() => run(async () => {
          await api(`${base}/me`, { method: 'DELETE' });
          window.location.assign('/dashboard');
        })}
      >
        You'll stop getting its notifications. What you added stays in the app, and you can join again with the same link.
      </ConfirmDialog>
      <ReportModal isOpen={open === 'report'} onClose={close} token={token} />
    </>
  );
}

function RunningApp({ app, token, onRefresh, onOff }) {
  const frame = useRef(null);
  const records = useRef(new Records());
  const live = useRef({ frameReady: false, loaded: false }); // the app gets its data once both are true
  const [online, setOnline] = useState(true);
  const [latest, setLatest] = useState(app.published_at);
  const [offerPush, dismissOffer] = useNotificationOffer(app.files);
  const base = `/api/apps/${encodeURIComponent(token)}/records`;
  const outdated = Date.parse(latest) > Date.parse(app.published_at);

  const doc = useMemo(() => {
    lockFrames(document); // before the app's code exists
    return appDocument(inlineLocalFiles(app.entry, app.files[app.entry], (p) => app.files[p]), app.me, useThemeStore.getState().resolved === 'dark');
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
        if (err.status === 404 || err.status === 403) return onOff(err.message);
        setOnline(false);
        retry = setTimeout(load, 3000);
      }
    };
    socket.on('connect', () => {
      socket.emit('app:join', { token }, (res) => {
        if (closed) return;
        if (res.status === 404 || res.status === 403) return onOff(res.error);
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
    socket.on('app:reload', load);
    socket.on('app:off', ({ message } = {}) => onOff(message));

    const actions = {
      add: ({ collection, data }) => api(base, { method: 'POST', body: { collection, data } }),
      update: ({ id, data }) => api(`${base}/${encodeURIComponent(id)}`, { method: 'PATCH', body: { data } }),
      remove: ({ id }) => api(`${base}/${encodeURIComponent(id)}`, { method: 'DELETE' }),
      calendar: offerCalendar,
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
        else if (result) put(result);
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
          <AppMenu app={app} token={token} />
        </div>
      </header>
      {offerPush && (
        <div className="flex shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-canvas-subtle px-3 py-2">
          <p className="min-w-0 flex-1 text-body-sm text-ink">This app sends reminders. Get them on this device?</p>
          <Button size="sm" onClick={() => { dismissOffer(); turnOnNotifications(); }}>Yes, notify me</Button>
          <button type="button" onClick={dismissOffer} className="icon-btn h-8 w-8" aria-label="No thanks" title="No thanks"><GoX size={16} /></button>
        </div>
      )}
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
