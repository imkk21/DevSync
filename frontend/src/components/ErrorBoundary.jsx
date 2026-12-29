import { Component } from 'react';

// Keeps a mistake in one page from leaving a blank screen. No icons or router here, so it can
// still draw when those are what failed. `resetKey`: going to another page clears the error.
export default class ErrorBoundary extends Component {
  state = { error: null };

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    console.error(error);
    if (import.meta.env.VITE_SENTRY_DSN) {
      import('@sentry/react').then((Sentry) => Sentry.captureException(error, { extra: { componentStack: info.componentStack } })).catch(() => {});
    }
  }

  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.setState({ error: null });
  }

  render() {
    if (!this.state.error) return this.props.children;
    return (
      <div role="alert" className="flex min-h-screen flex-col items-center justify-center bg-canvas px-6 text-center">
        <h1 className="text-headline-sm font-semibold text-ink">Something went wrong on this page</h1>
        <p className="mt-2 max-w-sm text-body-sm text-ink-muted">Your saved work is safe. Reloading usually fixes it.</p>
        <div className="mt-6 flex gap-2">
          <button type="button" onClick={() => window.location.reload()} className="btn btn-md btn-primary">Reload</button>
          <a href="/dashboard" className="btn btn-md btn-secondary">Go to your workspaces</a>
        </div>
      </div>
    );
  }
}
