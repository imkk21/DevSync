import { Link } from 'react-router-dom';
import useAuthStore from '../store/authStore';
import Navbar from '../components/layout/Navbar';

export default function NotFoundPage() {
  const user = useAuthStore((s) => s.user);
  return (
    <div className="min-h-screen bg-canvas">
      <Navbar />
      <main className="mx-auto flex max-w-md flex-col items-center px-4 pt-24 text-center">
        <p className="text-label-md text-ink-muted">404</p>
        <h1 className="mt-2 text-headline-md text-ink">There's nothing at this address</h1>
        <p className="mt-2 text-body-sm text-ink-muted">The link may be mistyped, or the page may have been removed.</p>
        <Link to={user ? '/dashboard' : '/'} className="btn btn-md btn-secondary mt-8">{user ? 'Go to your workspaces' : 'Go to DevSync'}</Link>
      </main>
    </div>
  );
}
