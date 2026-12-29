import { useState } from 'react';
import { GoDownload } from 'react-icons/go';
import { supabase } from '../../lib/supabase';
import { zipFiles } from '../../lib/workspaceFiles';
import { saveAs } from '../../lib/browser';
import { toast } from '../../store/toastStore';
import Button from '../ui/Button';

const PAGE = 1000; // Supabase returns at most this many rows per request

async function all(query) {
  const rows = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await query().order('id').range(from, from + PAGE - 1);
    if (error) throw error;
    rows.push(...data);
    if (data.length < PAGE) return rows;
  }
}

// Settings > Your data: one zip with the files of every workspace you own, and what you wrote elsewhere
export default function ExportFields({ userId, profile }) {
  const [step, setStep] = useState('');
  const mine = (table, column) => all(() => supabase.from(table).select('*').eq(column, userId));

  const run = async () => {
    setStep('Collecting your data…');
    try {
      const [workspaces, messages, comments, tasks, events, flashcards] = await Promise.all([
        mine('workspaces', 'owner_id'), mine('messages', 'user_id'), mine('comments', 'user_id'),
        mine('tasks', 'created_by'), mine('events', 'created_by'), mine('flashcards', 'user_id'),
      ]);
      // Links that let others in are keys, not data. Leave them out.
      const about = workspaces.map(({ public_token, ...w }) => w);
      const out = { 'data.json': JSON.stringify({ profile, workspaces: about, messages, comments, tasks, events, flashcards }, null, 2) };
      const folders = new Set();
      for (const [i, w] of workspaces.entries()) {
        setStep(`Workspace ${i + 1} of ${workspaces.length}…`);
        const base = w.name.replace(/[^\w. -]+/g, '-').trim() || 'workspace';
        let folder = base;
        for (let n = 2; folders.has(folder.toLowerCase()); n++) folder = `${base} (${n})`;
        folders.add(folder.toLowerCase());
        const files = await all(() => supabase.from('files').select('id, path, content').eq('workspace_id', w.id).eq('is_folder', false));
        for (const f of files) out[`workspaces/${folder}${f.path}`] = f.content;
      }
      saveAs('devsync-export.zip', zipFiles(out), 'application/zip');
      toast('Your data is downloaded', { tone: 'success' });
    } catch (err) {
      toast(`Couldn't export your data: ${err.message}`, { tone: 'error' });
    }
    setStep('');
  };

  return <Button variant="secondary" loading={!!step} onClick={run}>{!step && <GoDownload size={16} />} {step || 'Download my data'}</Button>;
}
