import { useEffect, useState } from 'react';
import { GoCopy, GoLinkExternal } from 'react-icons/go';
import { api } from '../../lib/api';
import { toast } from '../../store/toastStore';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import { timeAgo } from './WorkspaceCard';

// Publish the workspace's index.html as an app people use together, at its own link
export default function PublishAppModal({ isOpen, onClose, workspaceId, isOwner }) {
  const [app, setApp] = useState(null); // { token, published_at, people, active }
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [error, setError] = useState('');
  const path = `/api/workspaces/${workspaceId}/app`;
  const link = app?.token && `${window.location.origin}/a/${app.token}`;

  useEffect(() => {
    if (!isOpen) return;
    setError('');
    setConfirmOff(false);
    api(path).then(setApp).catch((err) => setError(err.message));
  }, [isOpen, path]);

  const run = async (method, done) => {
    setBusy(true);
    setError('');
    try {
      setApp(await api(path, { method }));
      setConfirmOff(false);
      toast(done, { tone: 'success' });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      toast('App link copied', { tone: 'success' });
    } catch {
      toast(`Couldn't copy. Here it is: ${link}`, { duration: 10000 });
    }
  };

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title="Publish as an app"
      description="Turn this workspace's index.html into an app your group uses together."
      footer={
        <>
          {link && isOwner && (
            <Button variant={confirmOff ? 'danger' : 'ghost'} className="mr-auto" disabled={busy} onClick={() => (confirmOff ? run('DELETE', 'App turned off') : setConfirmOff(true))}>
              {confirmOff ? 'Yes, turn it off' : 'Turn off'}
            </Button>
          )}
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button loading={busy} disabled={!app || (!link && !isOwner)} onClick={() => run('POST', link ? 'Update published' : 'Your app is live')}>
            {link ? 'Publish update' : 'Publish'}
          </Button>
        </>
      }
    >
      {link ? (
        <div className="space-y-5">
          <div className="flex items-center gap-2 rounded-md border border-line px-3 py-2">
            <span className="min-w-0 flex-1 truncate font-mono text-code-sm text-ink-muted">{link}</span>
            <button type="button" onClick={copy} className="icon-btn h-7 w-7" aria-label="Copy app link" title="Copy"><GoCopy size={14} /></button>
            <a href={link} target="_blank" rel="noreferrer" className="icon-btn h-7 w-7" aria-label="Open the app" title="Open the app"><GoLinkExternal size={14} /></a>
          </div>
          <p className="text-body-sm text-ink">
            {app.people === 1 ? '1 person has' : `${app.people} people have`} used it, {app.active} in the last 7 days. Last published {timeAgo(app.published_at)}.
          </p>
          <p className="text-body-sm text-ink-muted">
            Changes you make here stay private until you publish an update. The app's data is kept when you do.
          </p>
          {confirmOff && <Alert>The link stops working for everyone. The data is kept, but publishing again makes a new link.</Alert>}
        </div>
      ) : (
        <ul className="list-disc space-y-2 pl-5 text-body-sm text-ink-muted">
          <li>You get one link to share. People sign in, join, and see each other's changes live.</li>
          <li>They can use the app but can't open this workspace.</li>
          <li>The app can only use its own HTML, CSS and JavaScript files, nothing from other sites.</li>
          {app && !isOwner && <li className="text-ink">Only the workspace's owner can publish it the first time.</li>}
        </ul>
      )}
      {error && <Alert className="mt-5">{error}</Alert>}
    </Modal>
  );
}
