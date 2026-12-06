// "Install app": the browser's own install prompt (Chrome, Edge, Android). On iPhone and iPad
// the app is added from the share menu instead, so a short hint is shown there.
import { create } from 'zustand';

interface InstallState {
  prompt: any | null;
  installed: boolean;
}
export const useInstall = create<InstallState>(() => ({
  prompt: null,
  installed: typeof window !== 'undefined' && (window.matchMedia?.('(display-mode: standalone)').matches || (navigator as any).standalone === true),
}));

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    useInstall.setState({ prompt: e });
  });
  window.addEventListener('appinstalled', () => useInstall.setState({ prompt: null, installed: true }));
}

export async function install(): Promise<boolean> {
  const p = useInstall.getState().prompt;
  if (!p) return false;
  p.prompt();
  const r = await p.userChoice.catch(() => null);
  useInstall.setState({ prompt: null });
  return r?.outcome === 'accepted';
}

export const isIos = () => typeof navigator !== 'undefined' && /iphone|ipad|ipod/i.test(navigator.userAgent);
