import type { MobileIdentityWorkspace } from './mobile-identity-workspace';

export interface MobileWorkspaceBinding {
  readonly workspace: MobileIdentityWorkspace;
  readonly signal: AbortSignal;
  pickFiles(accept: string, multiple: boolean): void;
  saveExport(path: string, name: string): Promise<void>;
  isOwnedPickerInput(input: HTMLInputElement): boolean;
}

let activeBinding: MobileWorkspaceBinding | undefined;

export function isMobileWorkspace(): boolean {
  return Boolean(activeBinding && !activeBinding.signal.aborted);
}

export function readMobileDraft<T>(key: string): T | undefined {
  if (!activeBinding || activeBinding.signal.aborted) return undefined;
  return activeBinding.workspace.drafts[key] as T | undefined;
}

export function writeMobileDraft(key: string, value: unknown): void {
  if (!activeBinding || activeBinding.signal.aborted) return;
  if (!/^(upload|chat):/.test(key)) return;
  activeBinding.workspace.drafts[key] = value;
}

export function saveMobilePresentation(path: string, name: string): Promise<void> {
  const binding = activeBinding;
  if (!binding || binding.signal.aborted) {
    return Promise.reject(new Error('The PC connection ended. Reopen the original presentation.'));
  }
  return binding.saveExport(path, name);
}

/**
 * Binds Presenton's mobile workspace helpers directly in the top-level document so
 * tunneled fetch/EventSource requests share the same preload bridge as `<nimi-shell>`.
 */
export function bindMobileWorkspace(binding: MobileWorkspaceBinding): () => void {
  activeBinding = binding;
  let selectedInput: { id: string; input: HTMLInputElement } | undefined;

  const choose = (event: MouseEvent) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement) || input.type !== 'file') return;
    if (binding.isOwnedPickerInput(input)) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (binding.signal.aborted) return;
    const id = crypto.randomUUID();
    selectedInput = { id, input };
    binding.workspace.request(id, binding.signal, (value) => {
      const payload = value as { type?: string; id?: string; files?: File[] };
      if (payload?.type !== 'selected-files') return;
      const selection = selectedInput;
      if (!selection || selection.id !== payload.id || !selection.input.isConnected) return;
      const transfer = new DataTransfer();
      for (const file of payload.files ?? []) transfer.items.add(file);
      selection.input.files = transfer.files;
      selectedInput = undefined;
      selection.input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    if (!binding.workspace.files.length) {
      binding.pickFiles(input.accept, input.multiple);
    }
  };

  document.addEventListener('click', choose, true);
  return () => {
    document.removeEventListener('click', choose, true);
    selectedInput = undefined;
    if (activeBinding === binding) {
      activeBinding = undefined;
    }
  };
}
