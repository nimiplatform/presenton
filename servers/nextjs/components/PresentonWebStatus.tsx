'use client';
import { useEffect, useState } from 'react';

export default function PresentonWebStatus() {
  const [status, setStatus] = useState<{ registered: boolean; error: string } | null>(null);
  useEffect(() => {
    let active = true;
    void import('@nimiplatform/app-shell/runtime')
      .then(({ invokeShell }) => invokeShell<NonNullable<typeof status>>('presenton.web.status', {}))
      .then((value) => { if (active) setStatus(value); })
      .catch((error) => {
        if (active) setStatus({ registered: false, error: String(error?.message || error) });
      });
    return () => { active = false; };
  }, []);
  if (!status) return null;
  return (
    <section className="mt-6 rounded-lg border p-4" aria-live="polite">
      <h2 className="font-medium">Browser access</h2>
      <p className="mt-1 text-sm">
        {status.registered
          ? 'Keep Presenton open on this PC to edit your presentations from a browser.'
          : 'Browser access is unavailable. Check the connection in Nimi Home.'}
      </p>
      {status.error && <p className="mt-2 break-words text-sm text-red-700">{status.error}</p>}
    </section>
  );
}
