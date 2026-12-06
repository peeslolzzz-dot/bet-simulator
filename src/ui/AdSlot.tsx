// The ad space under the prediction slip (computer screens). Shows a Google AdSense unit once the
// site has one (VITE_ADSENSE_CLIENT and VITE_ADSENSE_SLOT, set from the repository's Actions
// variables at build time); until then, a short note of our own fills the space.
import { ExternalLink } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useI18n } from '../i18n';

const CLIENT = (import.meta.env.VITE_ADSENSE_CLIENT as string | undefined) || 'ca-pub-1307208402489049';
const SLOT = import.meta.env.VITE_ADSENSE_SLOT as string | undefined;
/** On once there is an ad unit (index.html already loads Google's script, which AdSense needs to review the site). */
export const ADS_ON = !!SLOT;

let loading: Promise<void> | null = null;
function loadAdSense(): Promise<void> {
  loading ??= new Promise((resolve, reject) => {
    if ((window as any).adsbygoogle?.loaded || document.querySelector('script[src*="adsbygoogle.js"]')) return resolve(); // index.html loads it; the queue waits for it
    const s = document.createElement('script');
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.src = `https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js?client=${encodeURIComponent(CLIENT!)}`;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error('ads'));
    document.head.appendChild(s);
  });
  return loading;
}

export function AdSlot() {
  const { t } = useI18n();
  const ref = useRef<HTMLModElement>(null);
  useEffect(() => {
    if (!ADS_ON) return;
    loadAdSense()
      .then(() => {
        if (ref.current && !ref.current.dataset.adsbygoogleStatus) ((window as any).adsbygoogle ||= []).push({});
      })
      .catch(() => {}); // blocked by an ad blocker: the space stays empty
  }, []);

  return (
    <div className="rounded-2xl border border-line bg-panel p-3">
      {ADS_ON && <div className="mb-2 text-[10px] font-semibold tracking-wider text-faint uppercase">{t('ad.label')}</div>}
      {ADS_ON ? (
        <ins
          ref={ref}
          className="adsbygoogle block min-h-[250px] w-full"
          data-ad-client={CLIENT}
          data-ad-slot={SLOT}
          data-ad-format="auto"
          data-full-width-responsive="true"
        />
      ) : (
        <div className="space-y-2 px-1 pb-1 text-sm text-muted">
          <p className="font-medium text-ink">{t('ad.houseTitle')}</p>
          <p>{t('ad.houseText')}</p>
          <a href="https://www.gamblingtherapy.org/" target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-ink underline underline-offset-2">
            GamblingTherapy.org <ExternalLink size={13} />
          </a>
        </div>
      )}
    </div>
  );
}
