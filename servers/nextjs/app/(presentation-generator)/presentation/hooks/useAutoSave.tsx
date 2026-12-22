'use client'
import { useWebWorkspace } from "@/lib/web-workspace-context";
import { useEffect, useRef, useCallback, useState } from 'react';
import { useDispatch, useSelector, useStore } from 'react-redux';
import { RootState } from '@/store/store';
import { PresentationGenerationApi } from '../../services/api/presentation-generation';
import { DashboardApi } from '../../services/api/dashboard';
import { normalizeBackendAssetUrls } from '@/utils/api';
import { addToHistory } from '@/store/slices/undoRedoSlice';
import type { PresentationData } from '@/store/slices/presentationGeneration';
import type { Slide } from '../../types/slide';
import type { AutoSaveSnapshot } from '../utils/autoSaveDiff';
import {
    createAutoSaveSnapshot,
    createPresentationUpdatePayload,
    fingerprintValue,
    getAutoSaveChanges,
    reconcileAutoSave,
} from '../utils/autoSaveDiff';

interface UseAutoSaveOptions {
    debounceMs?: number;
    chatPaused?: boolean;
}

function hasChanges(confirmed: AutoSaveSnapshot, draft: PresentationData) {
    if (confirmed.presentationId !== draft.id) return true;
    const changes = getAutoSaveChanges(confirmed, draft);
    return changes.structuralChange || changes.metadataChanged || changes.changedSlides.length > 0;
}

export const useAutoSave = ({
    debounceMs = 1000,
    chatPaused = false,
}: UseAutoSaveOptions = {}) => {
   
    const dispatch = useDispatch();
    const store = useStore<RootState>();
    const { presentationData, isStreaming, isLoading, isLayoutLoading } = useSelector(
        (state: RootState) => state.presentationGeneration
    );

    const saveTimeoutRef = useRef<NodeJS.Timeout | null>(null);
    const acknowledgedDataRef = useRef<AutoSaveSnapshot | null>(null);
    const latestDataRef = useRef<PresentationData | null>(presentationData);
    const autoSavePausedRef = useRef(true);
    const wasHydratingRef = useRef(false);
    const checkServerRef = useRef(false);
    const [saveIssue, setSaveIssue] = useState<'conflict' | 'failed' | null>(null);
    const saveIssueRef = useRef<'conflict' | 'failed' | null>(null);
    const updateSaveIssue = useCallback((next: 'conflict' | 'failed' | null) => {
        saveIssueRef.current = next;
        setSaveIssue(next);
    }, []);
    const pendingSaveRef = useRef(false);
    const saveLatestRef = useRef<() => Promise<void>>(async () => undefined);
    const isSavingRef = useRef(false);
    const activeSavePromiseRef = useRef<Promise<void> | null>(null);
    const [isSaving, setIsSaving] = useState<boolean>(false);

    const disconnected = useWebWorkspace()?.ready === false;
    const hydrating = isStreaming || isLoading || isLayoutLoading;
    const autoSavePaused = disconnected || hydrating || chatPaused;
    const epoch = useRef(0);

    useEffect(() => {
        if (disconnected) checkServerRef.current = true;
        return () => { epoch.current++; pendingSaveRef.current = false; };
    }, [disconnected, hydrating, presentationData?.id]);

    useEffect(() => {
        latestDataRef.current = presentationData;
        autoSavePausedRef.current = autoSavePaused;
    }, [presentationData, autoSavePaused]);

    const saveLatest = useCallback(async () => {
        const data = store.getState().presentationGeneration.presentationData ?? latestDataRef.current;
        if (!data || autoSavePausedRef.current) return;
        if (isSavingRef.current) {
            pendingSaveRef.current = true;
            return;
        }

        const started = epoch.current;
        const stale = () => epoch.current !== started;
        let acknowledged = acknowledgedDataRef.current;
        if (!acknowledged || acknowledged.presentationId !== data.id) {
            acknowledgedDataRef.current = createAutoSaveSnapshot(data);
            return;
        }

        let changes = getAutoSaveChanges(acknowledged, data);
        if (
            !changes.structuralChange &&
            !changes.metadataChanged &&
            changes.changedSlides.length === 0
        ) return;

        const initialAcknowledged = acknowledged;
        const initialChanges = changes;
        isSavingRef.current = true;
        setIsSaving(true);
        const executeSave = async () => {
            let currentAcknowledged = initialAcknowledged;
            let currentChanges = initialChanges;
            try {
                if (checkServerRef.current) {
                    const remote = await DashboardApi.getPresentation(data.id, { cache: 'no-store' });
                    if (stale()) return;
                    const confirmed = reconcileAutoSave(currentAcknowledged, data, normalizeBackendAssetUrls(remote));
                    if (!confirmed) {
                        updateSaveIssue('conflict');
                        return;
                    }
                    checkServerRef.current = false;
                    currentAcknowledged = confirmed;
                    acknowledgedDataRef.current = confirmed;
                    currentChanges = getAutoSaveChanges(confirmed, data);
                }

                if (currentChanges.structuralChange) {
                    // Serialize once after the debounce window. The API accepts the
                    // serialized body and avoids a second whole-deck stringify.
                    await PresentationGenerationApi.updatePresentationContent(
                        JSON.stringify(createPresentationUpdatePayload(data))
                    );
                    if (stale()) return;
                    acknowledgedDataRef.current = createAutoSaveSnapshot(data);
                } else {
                    let firstError: unknown = null;
                    const nextAcknowledged: AutoSaveSnapshot = {
                        ...currentAcknowledged,
                        slideFingerprints: { ...currentAcknowledged.slideFingerprints },
                    };

                    if (currentChanges.metadataChanged) {
                        try {
                            await PresentationGenerationApi.updatePresentationContent({
                                id: data.id,
                                title: data.title,
                            });
                            if (stale()) return;
                            nextAcknowledged.metadataFingerprint = fingerprintValue({
                                title: data.title,
                            });
                            acknowledgedDataRef.current = nextAcknowledged;
                        } catch (error) {
                            firstError = error;
                        }
                    }

                    for (const slide of currentChanges.changedSlides) {
                        if (stale()) return;
                        try {
                            await PresentationGenerationApi.updatePresentationSlide(
                                slide as Slide
                            );
                            if (stale()) return;
                            nextAcknowledged.slideFingerprints[slide.id] =
                                fingerprintValue(slide);
                            acknowledgedDataRef.current = nextAcknowledged;
                        } catch (error) {
                            firstError ??= error;
                        }
                    }

                    if (firstError) throw firstError;
                    acknowledgedDataRef.current = createAutoSaveSnapshot(data);
                }

                updateSaveIssue(null);
            } catch (error) {
                if (stale()) return;
                updateSaveIssue('failed');
                console.error('Auto-save failed:', error);
            } finally {
                isSavingRef.current = false;
                setIsSaving(false);

                if (pendingSaveRef.current && !autoSavePausedRef.current && latestDataRef.current) {
                    pendingSaveRef.current = false;
                    saveTimeoutRef.current = setTimeout(() => {
                        void saveLatestRef.current();
                    }, 250);
                }
            }
        };
        const run = executeSave();
        activeSavePromiseRef.current = run;
        try {
            await run;
        } finally {
            if (activeSavePromiseRef.current === run) {
                activeSavePromiseRef.current = null;
            }
        }
    }, [store, updateSaveIssue]);

    useEffect(() => {
        saveLatestRef.current = saveLatest;
    }, [saveLatest]);

    const beforeChatSend = useCallback(async () => {
        // A chat may modify the deck. Send it only after the most recent edit is confirmed.
        if (autoSavePausedRef.current || isSavingRef.current) {
            throw new Error('Wait for the presentation to finish saving, then send your message.');
        }
        if (saveIssue === 'conflict') {
            throw new Error('Resolve the presentation conflict before sending your message.');
        }
        const started = epoch.current;
        if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        await saveLatest();
        const draft = store.getState().presentationGeneration.presentationData;
        const confirmed = acknowledgedDataRef.current;
        if (started !== epoch.current || !draft || !confirmed || hasChanges(confirmed, draft)) {
            throw new Error('Your edits have not been saved. Check the presentation before sending your message.');
        }
    }, [saveLatest, saveIssue, store]);

    const beforeExport = useCallback(async () => {
        // Export renders slides from the PC backend. Confirm all pending edits before starting.
        const hasConflict = () => saveIssueRef.current === 'conflict';
        if (autoSavePausedRef.current) {
            throw new Error('Wait for the PC workspace connection before exporting.');
        }
        if (hasConflict()) {
            throw new Error('Resolve the presentation conflict before exporting.');
        }
        const started = epoch.current;
        if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current);
            saveTimeoutRef.current = null;
        }
        if (activeSavePromiseRef.current) {
            await activeSavePromiseRef.current;
        }
        if (saveTimeoutRef.current) {
            clearTimeout(saveTimeoutRef.current);
            saveTimeoutRef.current = null;
        }
        if (started !== epoch.current || autoSavePausedRef.current) {
            throw new Error('Wait for the presentation to finish saving before exporting.');
        }
        await saveLatest();
        if (hasConflict()) {
            throw new Error('Resolve the presentation conflict before exporting.');
        }
        const draft = store.getState().presentationGeneration.presentationData;
        const confirmed = acknowledgedDataRef.current;
        if (started !== epoch.current || !draft || !confirmed || hasChanges(confirmed, draft)) {
            throw new Error('Your latest slide edits have not been saved. Retry saving before exporting.');
        }
    }, [saveLatest, store]);

    const acceptChatRefresh = useCallback((remote: PresentationData) => {
        const draft = store.getState().presentationGeneration.presentationData;
        const confirmed = acknowledgedDataRef.current;
        if (!draft || draft.id !== remote.id || !confirmed) return false;
        const server = createAutoSaveSnapshot(remote);
        if (hasChanges(confirmed, draft) && hasChanges(server, draft)) {
            // A user edit landed while the assistant was working. Keep the editor
            // intact and compare the server version when autosave resumes.
            checkServerRef.current = true;
            return false;
        }
        acknowledgedDataRef.current = server;
        updateSaveIssue(null);
        return true;
    }, [store, updateSaveIssue]);

    // Effect to trigger auto-save when presentation data changes
    useEffect(() => {
        if (!presentationData) return;

        const changedDeck = acknowledgedDataRef.current?.presentationId !== presentationData.id;
        if (changedDeck || hydrating || wasHydratingRef.current) {
            // A chat pause alone tells us nothing about what the server saved.
            acknowledgedDataRef.current = createAutoSaveSnapshot(presentationData);
            wasHydratingRef.current = hydrating;
            pendingSaveRef.current = false;
            updateSaveIssue(null);
        }
        if (hydrating) return;
        dispatch(addToHistory({ slides: presentationData.slides, actionType: "AUTO_SAVE" }));
        if (autoSavePaused || changedDeck) return;

        saveTimeoutRef.current = setTimeout(() => {
            void saveLatestRef.current();
        }, debounceMs);
        return () => {
            if (saveTimeoutRef.current) clearTimeout(saveTimeoutRef.current);
        };
    }, [
        presentationData,
        hydrating,
        autoSavePaused,
        debounceMs,
        dispatch,
        updateSaveIssue,
    ]);
    
    return { isSaving, saveIssue, retrySave: autoSavePaused ? undefined : saveLatest, beforeChatSend, beforeExport, acceptChatRefresh };
};
