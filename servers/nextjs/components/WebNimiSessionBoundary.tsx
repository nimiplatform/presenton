'use client';
import { useEffect, useRef, useState, type ReactNode, type CSSProperties } from 'react';
import { createWebNimiAppSession } from '@nimiplatform/kit/auth/app/web';
import { NimiAppAccessGate, NimiAppSessionProvider, type NimiAppScope } from '@nimiplatform/kit/auth/app';
import { NimiThemeProvider, TooltipProvider } from '@nimiplatform/kit/ui';
import { createWorkspaceTransport, installInPageWorkspaceBridge } from '@/lib/web-workspace';
import { WebWorkspaceContext, webLanguage } from '@/lib/web-workspace-context';
import { store } from '@/store/store';
import RemoteAccountHeader from './RemoteAccountHeader';

// @nimi-authority: rule.nimi.platform.ui-design-system.remote-app-session
export default function WebNimiSessionBoundary({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<ReturnType<typeof createWebNimiAppSession>>();
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    const update = () => setDark(query.matches);
    update();
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  const language = webLanguage();
  const zh = language === 'zh';
  useEffect(() => {
    const current = createWebNimiAppSession(JSON.parse(process.env.NEXT_PUBLIC_NIMI_WEB_CONFIG!));
    setSession(current);
    void current.start();
    return () => current.dispose();
  }, []);
  if (!session) return <p role="status">{zh ? '正在连接 Nimi…' : 'Connecting to Nimi…'}</p>;
  return <NimiThemeProvider scheme={dark ? 'dark' : 'light'} accentPack="nimi-accent"><TooltipProvider><NimiAppSessionProvider session={session}>
    <div className="presenton-web" style={{ '--presenton-shell-bar': '45px' } as CSSProperties}>
      <RemoteAccountHeader/>
      <NimiAppAccessGate retainWebView externalAccountControl title="Presenton" language={language} webApp={{
        iconUrl: '/logo-with-bg.png', introductionUrl: '/apps/presenton',
        description: zh ? '从主题或文档生成幻灯片，在浏览器中编辑并导出电脑上的演示文稿。' :
          'Turn a brief or document into slides, then edit and export presentations from your PC workspace.'
      }}>
        {view => <PCWorkspace key={view.viewKey} scope={view.scope}>{children}</PCWorkspace>}
      </NimiAppAccessGate>
    </div>
  </NimiAppSessionProvider></TooltipProvider></NimiThemeProvider>;
}

function PCWorkspace({ scope, children }: { scope: NimiAppScope | null; children: ReactNode }) {
  const close = useRef<(() => void) | undefined>(undefined);
  const [bound, setBound] = useState<NimiAppScope | null>(null);
  const [error, setError] = useState('');
  const [attempt, retry] = useState(0);
  const zh = webLanguage() === 'zh';
  useEffect(() => () => {
    close.current?.();
    store.dispatch({ type: 'webWorkspace/closed' });
  }, []);
  useEffect(() => {
    if (!scope) return;
    let active = true;
    setError('');
    void createWorkspaceTransport(scope).then(transport => {
      if (!active || scope.signal.aborted) { transport.dispose(); return; }
      close.current?.();
      const uninstall = installInPageWorkspaceBridge(transport, scope.signal, location.origin);
      close.current = () => { uninstall(); transport.dispose(); };
      setBound(scope);
    }).catch(cause => { if (active && !scope.signal.aborted) setError(String(cause.message || cause)); });
    return () => { active = false; };
  }, [scope, attempt]);
  if (!bound) return <main className="mx-auto max-w-lg space-y-4 p-6" aria-live="polite">
    <h1 className="text-2xl font-semibold">{zh ? '连接演示文稿工作区' : 'Connect to your presentations'}</h1>
    <p>{zh ? '在电脑上打开 Presenton，让浏览器访问同一份文稿、素材和导出工具。' : 'Open Presenton on your PC to use its decks, assets and export tools here.'}</p>
    <p className="break-words">{error || (zh ? '正在连接电脑…' : 'Connecting to your PC…')}</p>
    {error && <button className="rounded border px-4 py-2" onClick={() => retry(value => value + 1)}>{zh ? '重新连接' : 'Retry PC connection'}</button>}
  </main>;
  const ready = scope === bound && !bound.signal.aborted;
  return <WebWorkspaceContext.Provider value={{scope, ready}}>
    {!ready && <p role="status" className="border-b bg-amber-50 px-4 py-2 text-sm text-amber-950">{error || (zh ? '连接恢复后可保存和生成。你仍可编辑当前草稿。' : 'You can keep editing this draft. Saving and generation resume when your PC reconnects.')}
      {error && <button className="ml-2 underline" onClick={() => retry(value => value + 1)}>{zh ? '重试' : 'Retry'}</button>}</p>}
    {children}
  </WebWorkspaceContext.Provider>;
}
