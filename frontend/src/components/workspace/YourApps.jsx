import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { GoRocket } from 'react-icons/go';
import { api } from '../../lib/api';
import { timeAgo } from './WorkspaceCard';

// Dashboard: the group apps you use, whoever made them
export default function YourApps({ onLoaded }) {
  const [apps, setApps] = useState([]);
  useEffect(() => {
    api('/api/me/apps').then((list) => { setApps(list); onLoaded(list.length); }).catch(() => onLoaded(0));
  }, [onLoaded]);
  if (!apps.length) return null;
  return (
    <section aria-labelledby="your-apps" className="mt-8">
      <h2 id="your-apps" className="text-label-lg font-semibold text-ink">Your apps</h2>
      <ul className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {apps.map((a) => (
          <li key={a.token}>
            <Link to={`/a/${a.token}`} className="card flex items-center gap-3 p-4 hover:border-line-strong">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-brand-soft text-brand-fg"><GoRocket size={18} aria-hidden="true" /></span>
              <span className="min-w-0">
                <span className="block truncate text-label-md text-ink">{a.name}</span>
                <span className="mt-1 block truncate text-body-sm text-ink-muted">{a.description || `Last used ${timeAgo(a.last_used_at)}`}</span>
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
