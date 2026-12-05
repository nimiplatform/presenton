'use client';
import { NimiConnectionTrigger, useNimiAppSession } from '@nimiplatform/kit/auth/app';
import { webLanguage } from '@/lib/web-workspace-context';

export default function RemoteAccountHeader() {
  const { snapshot } = useNimiAppSession();
  if (snapshot.identity.status !== 'signed-in') return null;
  return <header className="sticky top-0 z-[70] flex h-[45px] items-center justify-between gap-3 border-b px-4" style={{background:'var(--nimi-surface-card)',color:'var(--nimi-text-primary)'}}>
    <span className="font-semibold">Presenton</span>
    <NimiConnectionTrigger language={webLanguage()} variant="pill" />
  </header>;
}
