'use client';
import { useEffect, useState, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import WebNimiSessionBoundary from './WebNimiSessionBoundary';
import MobileNimiSessionBoundary from './MobileNimiSessionBoundary';

/**
 * Local dev / mobile-capable boundary used only by dev server and mobile carrier
 * builds. Hosted Web builds (`dist-web/`) alias directly to `WebNimiSessionBoundary`
 * so neither `@nimiplatform/app-shell/runtime` nor `@nimiplatform/app-shell/mobile`
 * enters the Hosted Web module graph.
 */
export default function RemoteNimiSessionBoundary({ children }: { children: ReactNode }) {
  const [mobile, setMobile] = useState<boolean>();
  useEffect(() => {
    setMobile(Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android');
  }, []);
  if (mobile === undefined) return <p className="p-6">Opening Presenton…</p>;
  return mobile
    ? <MobileNimiSessionBoundary>{children}</MobileNimiSessionBoundary>
    : <WebNimiSessionBoundary>{children}</WebNimiSessionBoundary>;
}
