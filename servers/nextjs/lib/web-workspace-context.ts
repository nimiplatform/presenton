'use client';
import { createContext, useContext } from 'react';
import type { NimiAppScope } from '@nimiplatform/kit/core/app-session';

export const WebWorkspaceContext = createContext<{ scope: NimiAppScope | null; ready: boolean } | null>(null);
export const useWebWorkspace = () => useContext(WebWorkspaceContext);

export function webLanguage() {
  return typeof navigator !== 'undefined' && navigator.language.toLowerCase().startsWith('zh') ? 'zh' : 'en';
}
