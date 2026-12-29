import { useCallback, useEffect, useMemo, useState } from 'react';
import { GoCopy, GoDownload, GoLinkExternal, GoPencil, GoShareAndroid, GoTrash } from 'react-icons/go';
import { api } from '../../lib/api';
import { columnsOf, reader, toCsv } from '../../lib/appData';
import { copyText, saveAs, shareLink } from '../../lib/browser';
import { toast } from '../../store/toastStore';
import Modal from '../ui/Modal';
import Button from '../ui/Button';
import Alert from '../ui/Alert';
import Avatar from '../ui/Avatar';
import Input from '../ui/Input';
import QrCode from '../ui/QrCode';
import Switch from '../ui/Switch';
import ToggleGroup from '../ui/ToggleGroup';
import { timeAgo } from './WorkspaceCard';

const ROWS_SHOWN = 200;
const TABS = [{ id: 'share', label: 'Share' }, { id: 'people', label: 'People' }, { id: 'data', label: 'Data' }, { id: 'versions', label: 'Versions' }];
const failed = (err) => toast(err.message, { tone: 'error' });

// Loads a list when its tab opens; `null` while loading
function useList(path) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => api(path).then(setList).catch((err) => setError(err.message)), [path]);
  useEffect(() => { load(); }, [load]);
  return { list, setList, load, error };
}

function ListState({ list, error, empty }) {
  if (error) return <Alert>{error}</Alert>;
  if (!list) return <div className="space-y-2">{[0, 1, 2].map((i) => <div key={i} className="skeleton h-10" />)}</div>;
  if (!list.length) return <p className="py-8 text-center text-body-sm text-ink-muted">{empty}</p>;
  return null;
}

function Share({ app, link, name, path, isOwner, onChange, note, setNote }) {
  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2 rounded-md border border-line px-3 py-2">
        <span className="min-w-0 flex-1 truncate font-mono text-code-sm text-ink-muted">{link}</span>
        <button type="button" onClick={() => copyText(link, 'App link copied')} className="icon-btn h-7 w-7" aria-label="Copy app link" title="Copy"><GoCopy size={14} /></button>
        <button type="button" onClick={() => shareLink(name, link)} className="icon-btn h-7 w-7" aria-label="Share app link" title="Share"><GoShareAndroid size={14} /></button>
        <a href={link} target="_blank" rel="noreferrer" className="icon-btn h-7 w-7" aria-label="Open the app" title="Open the app"><GoLinkExternal size={14} /></a>
      </div>
      <p className="text-body-sm text-ink">
        {app.people === 1 ? '1 person has' : `${app.people} people have`} used it, {app.active} in the last 7 days. Last published {timeAgo(app.published_at)}.
      </p>
      <Input
        label="What changed (optional)"
        value={note}
        maxLength={200}
        onChange={(e) => setNote(e.target.value)}
        placeholder="e.g. Added a dates page"
        hint="Shown in Versions. Changes you make here stay private until you publish an update, and the app's data is kept."
      />
      {isOwner && (
        <Switch
          label="Let others make their own copy"
          hint="People using the app can start a workspace with its code. They never get its data."
          checked={app.copyable}
          onChange={(copyable) => api(path, { method: 'PATCH', body: { copyable } }).then(onChange).catch(failed)}
        />
      )}
      <QrCode text={link} name={name} />
    </div>
  );
}

function People({ path, live }) {
  const { list, load, error } = useList(`${path}/people`);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [removing, setRemoving] = useState(null); // user id being confirmed
  const [removeData, setRemoveData] = useState(false);

  const announce = async (e) => {
    e.preventDefault();
    setBusy(true);
    try {
      const { sent } = await api(`${path}/announce`, { method: 'POST', body: { text } });
      toast(sent ? `Sent to ${sent} ${sent === 1 ? 'person' : 'people'}` : 'Nobody else uses this app yet', { tone: 'success' });
      setText('');
    } catch (err) {
      failed(err);
    }
    setBusy(false);
  };
  const setBlocked = async (userId, blocked) => {
    setBusy(true);
    try {
      await api(`${path}/people/${userId}`, { method: 'PATCH', body: { blocked, removeData: blocked && removeData } });
      setRemoving(null);
      setRemoveData(false);
      await load();
    } catch (err) {
      failed(err);
    }
    setBusy(false);
  };

  return (
    <div className="space-y-5">
      {live && (
        <form onSubmit={announce} className="flex items-end gap-2">
          <div className="min-w-0 flex-1">
            <Input label="Message everyone" value={text} required maxLength={200} onChange={(e) => setText(e.target.value)} placeholder="e.g. Practice moved to room 12" />
          </div>
          <Button type="submit" variant="secondary" loading={busy && !removing}>Send</Button>
        </form>
      )}
      <ListState list={list} error={error} empty="Nobody has used the app yet." />
      <ul className="divide-y divide-line">
        {list?.map((p) => (
          <li key={p.user_id} className="py-2.5">
            <div className="flex items-center gap-3">
              <Avatar name={p.name} id={p.user_id} src={p.avatar_url} size={28} />
              <div className="min-w-0 flex-1">
                <p className="truncate text-label-md text-ink">{p.name}</p>
                <p className="mt-0.5 text-label-sm text-ink-subtle">{p.blocked ? 'Removed' : `Last here ${timeAgo(p.last_used_at)}`}</p>
              </div>
              {p.team && <span className="badge">Team</span>}
              {!p.team && p.blocked && <Button size="sm" variant="secondary" disabled={busy} onClick={() => setBlocked(p.user_id, false)}>Allow back</Button>}
              {!p.team && !p.blocked && removing !== p.user_id && <Button size="sm" variant="ghost" onClick={() => { setRemoving(p.user_id); setRemoveData(false); }}>Remove</Button>}
            </div>
            {removing === p.user_id && (
              <div className="mt-3 rounded-md border border-line bg-canvas-subtle p-3">
                <p className="text-body-sm text-ink">They won't be able to open the app, even with the link.</p>
                <label className="mt-2 flex items-center gap-2 text-body-sm text-ink">
                  <input type="checkbox" checked={removeData} onChange={(e) => setRemoveData(e.target.checked)} className="accent-brand" />
                  Also delete everything they added. This can't be undone.
                </label>
                <div className="mt-3 flex gap-2">
                  <Button size="sm" variant="danger" loading={busy} onClick={() => setBlocked(p.user_id, true)}>Remove</Button>
                  <Button size="sm" variant="secondary" onClick={() => setRemoving(null)}>Cancel</Button>
                </div>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function Data({ path, token, name, isOwner }) {
  const { list, setList, load, error } = useList(`${path}/records`);
  const [picked, setPicked] = useState('');
  const [editing, setEditing] = useState(null); // { id, json }
  const [confirm, setConfirm] = useState(null); // a record id, or 'all'
  const [busy, setBusy] = useState(false);

  const collections = useMemo(() => [...new Set((list || []).map((r) => r.collection))].sort(), [list]);
  const collection = collections.includes(picked) ? picked : collections[0];
  const rows = useMemo(() => (list || []).filter((r) => r.collection === collection), [list, collection]);
  const read = useMemo(() => reader(list || []), [list]);
  const columns = columnsOf(rows);
  const recordPath = (id) => `/api/apps/${encodeURIComponent(token)}/records/${id}`; // tells everyone using the app

  const run = async (action) => {
    setBusy(true);
    try {
      await action();
      setConfirm(null);
      setEditing(null);
    } catch (err) {
      failed(err);
    }
    setBusy(false);
  };
  const remove = (id) => run(async () => {
    await api(recordPath(id), { method: 'DELETE' });
    setList((all) => all.filter((r) => r.id !== id));
  });
  const save = () => run(async () => {
    let data;
    try {
      data = JSON.parse(editing.json);
    } catch {
      throw new Error("That isn't valid JSON. Check the quotes and commas.");
    }
    const saved = await api(recordPath(editing.id), { method: 'PATCH', body: { data } });
    setList((all) => all.map((r) => (r.id === saved.id ? saved : r)));
  });
  const clear = () => run(async () => {
    await api(`${path}/records?collection=${encodeURIComponent(collection)}`, { method: 'DELETE' });
    await load();
  });

  if (!list?.length) return <ListState list={list} error={error} empty="The app has no data yet. What people add will show up here." />;
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <select value={collection} onChange={(e) => { setPicked(e.target.value); setEditing(null); setConfirm(null); }} aria-label="Collection" className="input h-8 w-auto max-w-full py-0">
          {collections.map((c) => <option key={c} value={c}>{c} ({list.filter((r) => r.collection === c).length})</option>)}
        </select>
        <Button size="sm" variant="secondary" onClick={() => saveAs(`${name} ${collection}.csv`, toCsv(rows, list), 'text/csv')}><GoDownload size={14} /> Spreadsheet</Button>
        {isOwner && <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setConfirm('all')}>Delete all</Button>}
      </div>
      {confirm === 'all' && (
        <div className="rounded-md border border-line bg-canvas-subtle p-3">
          <p className="text-body-sm text-ink">Delete all {rows.length} records in “{collection}” for everyone? This can't be undone.</p>
          <div className="mt-3 flex gap-2">
            <Button size="sm" variant="danger" loading={busy} onClick={clear}>Delete all</Button>
            <Button size="sm" variant="secondary" onClick={() => setConfirm(null)}>Cancel</Button>
          </div>
        </div>
      )}
      {editing && (
        <div className="rounded-md border border-line bg-canvas-subtle p-3">
          <label className="block">
            <span className="text-label-md text-ink">Edit this record</span>
            <textarea value={editing.json} onChange={(e) => setEditing({ ...editing, json: e.target.value })} spellCheck={false} rows={8} className="input input-multiline mt-1.5 font-mono text-code-sm" />
          </label>
          <div className="mt-3 flex gap-2">
            <Button size="sm" loading={busy} onClick={save}>Save</Button>
            <Button size="sm" variant="secondary" onClick={() => setEditing(null)}>Cancel</Button>
          </div>
        </div>
      )}
      <div className="max-h-80 overflow-auto rounded-md border border-line">
        <table className="w-full text-left text-body-sm">
          <thead className="sticky top-0 bg-canvas-subtle text-label-sm text-ink-muted">
            <tr>
              {columns.map((c) => <th key={c} scope="col" className="whitespace-nowrap px-3 py-2 font-medium">{c}</th>)}
              <th scope="col" className="whitespace-nowrap px-3 py-2 font-medium">Added by</th>
              {token && <th scope="col" className="px-3 py-2"><span className="sr-only">Actions</span></th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {[...rows].reverse().slice(0, ROWS_SHOWN).map((r) => (
              <tr key={r.id}>
                {columns.map((c) => <td key={c} className="max-w-[220px] truncate px-3 py-2 text-ink" title={read(r.data[c])}>{read(r.data[c])}</td>)}
                <td className="whitespace-nowrap px-3 py-2 text-ink-muted">{r.byName}, {timeAgo(r.at)}</td>
                {token && (
                  <td className="whitespace-nowrap px-2 py-1 text-right">
                    {confirm === r.id ? (
                      <Button size="sm" variant="danger" loading={busy} onClick={() => remove(r.id)} onBlur={() => setConfirm(null)} autoFocus>Delete?</Button>
                    ) : (
                      <>
                        <button type="button" onClick={() => setEditing({ id: r.id, json: JSON.stringify(r.data, null, 2) })} className="icon-btn h-7 w-7" aria-label="Edit record" title="Edit"><GoPencil size={14} /></button>
                        <button type="button" onClick={() => setConfirm(r.id)} className="icon-btn h-7 w-7" aria-label="Delete record" title="Delete"><GoTrash size={14} /></button>
                      </>
                    )}
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length > ROWS_SHOWN && <p className="text-label-sm text-ink-subtle">Showing the newest {ROWS_SHOWN} of {rows.length}. The spreadsheet has them all.</p>}
    </div>
  );
}

function Versions({ path, current, live, onChange }) {
  const { list, error } = useList(`${path}/versions`);
  const [busy, setBusy] = useState('');
  const restore = async (id) => {
    setBusy(id);
    try {
      onChange(await api(`${path}/versions/${id}/restore`, { method: 'POST' }));
      toast('That version is live again', { tone: 'success' });
    } catch (err) {
      failed(err);
    }
    setBusy('');
  };
  return (
    <div>
      <p className="text-body-sm text-ink-muted">The last 10 versions. Putting one back changes what people see at the link. Your files here and the app's data stay as they are.</p>
      <div className="mt-3"><ListState list={list} error={error} empty="Versions appear here from the next time you publish." /></div>
      <ul className="divide-y divide-line">
        {list?.map((v) => (
          <li key={v.id} className="flex items-center gap-3 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-label-md text-ink">{v.note || 'No note'}</p>
              <p className="mt-0.5 text-label-sm text-ink-subtle">{v.by}, {timeAgo(v.published_at)}</p>
            </div>
            {v.id === current ? <span className="badge">Live now</span> : live && (
              <Button size="sm" variant="secondary" loading={busy === v.id} disabled={!!busy} onClick={() => restore(v.id)}>Put back</Button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// Publish the workspace's index.html as an app people use together, at its own link, and run it
export default function PublishAppModal({ isOpen, onClose, workspaceId, workspaceName, isOwner }) {
  const [app, setApp] = useState(null); // { token, published_at, copyable, version_id, people, active }
  const [tab, setTab] = useState('share');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirmOff, setConfirmOff] = useState(false);
  const [error, setError] = useState('');
  const path = `/api/workspaces/${workspaceId}/app`;
  const link = app?.token && `${window.location.origin}/a/${app.token}`;
  const name = workspaceName || 'App';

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
      setApp(await api(path, { method, body: method === 'POST' ? { note } : undefined }));
      setConfirmOff(false);
      setNote('');
      toast(done, { tone: 'success' });
    } catch (err) {
      setError(err.message);
    }
    setBusy(false);
  };
  const published = !!app?.published_at; // may be turned off now, but its people, data and versions are kept

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      size={published ? 'lg' : 'md'}
      title={published ? 'Your app' : 'Publish as an app'}
      description={published ? undefined : "Turn this workspace's index.html into an app your group uses together."}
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
      {confirmOff && <Alert className="mb-5">The link stops working for everyone. The data is kept, but publishing again makes a new link.</Alert>}
      {published && <ToggleGroup label="App section" stretch className="mb-5 !flex" value={tab} onChange={setTab} options={TABS} />}
      {(!published || tab === 'share') && (link ? (
        <Share app={app} link={link} name={name} path={path} isOwner={isOwner} onChange={setApp} note={note} setNote={setNote} />
      ) : (
        <ul className="list-disc space-y-2 pl-5 text-body-sm text-ink-muted">
          {published && <li className="text-ink">The app is turned off. Publishing it again makes a new link; its people and data are still here.</li>}
          <li>You get one link to share. People sign in, join, and see each other's changes live.</li>
          <li>They can use the app but can't open this workspace.</li>
          <li>The app can only use its own HTML, CSS and JavaScript files, nothing from other sites.</li>
          {app && !isOwner && <li className="text-ink">Only the workspace's owner can publish it the first time.</li>}
        </ul>
      ))}
      {published && tab === 'people' && <People path={path} live={!!link} />}
      {published && tab === 'data' && <Data path={path} token={app.token} name={name} isOwner={isOwner} />}
      {published && tab === 'versions' && <Versions key={app.version_id} path={path} current={app.version_id} live={!!link} onChange={setApp} />}
      {error && <Alert className="mt-5">{error}</Alert>}
    </Modal>
  );
}
