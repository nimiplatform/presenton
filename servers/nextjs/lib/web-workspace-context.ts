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
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}
