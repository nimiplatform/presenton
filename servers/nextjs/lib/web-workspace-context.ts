'use client';
import { createContext, useContext } from 'react';
import type { NimiAppScope, NimiShellElement } from '@nimiplatform/app-shell';

export const WebWorkspaceContext = createContext<{
  scope: NimiAppScope | null;
  ready: boolean;
  shell?: NimiShellElement | null;
} | null>(null);

export const useWebWorkspace = () => useContext(WebWorkspaceContext);

export function webLanguage(): 'en' | 'zh' {
  const query = typeof location !== 'undefined' && new URLSearchParams(location.search).get('lang');
  const language = query && /^(zh|en)([-_]|$)/i.test(query) ? query : typeof navigator !== 'undefined' ? navigator.language : 'en';
  return /^zh([-_]|$)/i.test(language) ? 'zh' : 'en';
}
