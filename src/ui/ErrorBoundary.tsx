// If the app ever fails while drawing a screen, show what happened and a way back instead of a
// blank page. Nothing is lost: predictions and balance stay stored on the device.
import { Component, type ReactNode } from 'react';

export class ErrorBoundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error(error);
  }

  render() {
    const e = this.state.error;
    if (!e) return this.props.children;
    return (
      <div className="flex min-h-screen items-center justify-center p-6" style={{ background: '#0b100d', color: '#e8efe9' }}>
        <div className="w-full max-w-sm rounded-2xl border border-line bg-panel p-6 text-center">
          <div className="display mb-2 text-xl font-semibold">Something went wrong</div>
          <p className="mb-5 text-sm text-muted">Your predictions and balance are safe on this device. Reload to carry on.</p>
          <button onClick={() => location.replace(location.pathname + '#matches')} className="h-11 w-full rounded-lg bg-chalk font-semibold text-chalk-ink">
            Reload
          </button>
          <p className="mt-4 text-xs break-words text-faint">{e.message}</p>
        </div>
      </div>
    );
  }
}
