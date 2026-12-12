'use client';
import { lazy, Suspense, type ReactNode } from 'react';
import { Capacitor } from '@capacitor/core';
import WebNimiSessionBoundary from './WebNimiSessionBoundary';

const AndroidBoundary = lazy(() => import('./MobileNimiSessionBoundary'));

export default function RemoteNimiSessionBoundary({ children }: { children: ReactNode }) {
  const android = Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  const mobileEntry = new URLSearchParams(location.search).get('presentonMobile') === '1';
  if (android !== mobileEntry) {
    return <p role="alert">Reopen Presenton from the Android app or the browser link for this workspace.</p>;
  }
  return android
    ? <Suspense fallback={<p className="p-6">Opening Presenton…</p>}>
        <AndroidBoundary>{children}</AndroidBoundary>
      </Suspense>
    : <WebNimiSessionBoundary>{children}</WebNimiSessionBoundary>;
}
