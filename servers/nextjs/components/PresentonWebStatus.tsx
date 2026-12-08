'use client';
import { useEffect, useState } from 'react';

export default function PresentonWebStatus() {
  const [status, setStatus] = useState({ registered: false, error: '', transferNote: '' });
  useEffect(() => {
    let active = true;
    void import('@nimiplatform/app-shell/runtime')
      .then(({ invokeShell }) => invokeShell<typeof status>('presenton.web.status', {}))
      .then((value) => { if (active) setStatus(value); })
      .catch((error) => {
        if (active) setStatus({ registered: false, error: String(error?.message || error), transferNote: '' });
      });
    return () => { active = false; };
  }, []);
  return (
    <section className="mt-6 rounded-lg border p-4" aria-live="polite">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Browser access</h2>
        <nimi-status-pill variant="compact" align="end" />
      </div>
      <p className="mt-1 text-sm">
        {status.registered
          ? 'This PC workspace is connected via Nimi pc-app-tunnel. Keep Presenton open to work on the same presentations from your browser.'
          : 'The PC workspace tunnel is not active yet.'}
      </p>
      {status.error && <p className="mt-2 break-words text-sm text-red-700">{status.error}</p>}
      {status.transferNote && (
        <details className="mt-2 text-sm">
          <summary>Connection details</summary>
          <p className="mt-2 break-words">{status.transferNote}</p>
        </details>
      )}
    </section>
  );
}
