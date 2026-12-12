'use client';

import { Suspense, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { webLanguage } from '@/lib/web-workspace-context';
import { Provider } from 'react-redux';
import { store } from '../store/store';
import MotionPreferences from '@/components/motion/MotionPreferences';
import NimiSessionBoundary from '@/components/NimiSessionBoundary';

function DocumentLanguage() {
  const lang = useSearchParams().get('lang');
  useEffect(() => {
    document.documentElement.lang = webLanguage();
  }, [lang]);
  return null;
}

export function Providers({ children }: { children: React.ReactNode }) {
  return <Provider store={store}>
      <Suspense fallback={null}><DocumentLanguage /></Suspense>
      <MotionPreferences />
      <NimiSessionBoundary>{children}</NimiSessionBoundary>
  </Provider>;
}
