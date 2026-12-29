'use client';

import { useEffect } from 'react';

export function PwaRegistration() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production' || !('serviceWorker' in navigator)) {
      return;
    }

    const register = () => {
      // Argus serves a single-origin build; use a fixed cache
      // buster instead of the donor's Next.js env version.
      const scriptUrl = '/sw.js?v=argus';

      void navigator.serviceWorker
        .register(scriptUrl, {
          scope: '/',
          updateViaCache: 'none',
        })
        .catch((error: unknown) => {
          console.error('Failed to register the Pi Web service worker:', error);
        });
    };

    if (document.readyState === 'complete') {
      register();
      return;
    }

    window.addEventListener('load', register, { once: true });
    return () => window.removeEventListener('load', register);
  }, []);

  return null;
}
