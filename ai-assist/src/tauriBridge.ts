import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { open, confirm, message } from '@tauri-apps/plugin-dialog';
import { check } from '@tauri-apps/plugin-updater';
import { relaunch } from '@tauri-apps/plugin-process';

export interface MissingField {
    row_idx: number;
    col_idx: number;
    row_name: string;
    field_name: string;
}

export interface FieldUpdate {
    row_idx: number;
    col_idx: number;
    value: string;
}

export interface ProgressPayload {
    current: number;
    total: number;
    message: string;
}

export const isTauriRuntime =
    typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type ListenerFn<T> = (event: { payload: T }) => void;

const webListeners = new Map<string, Set<ListenerFn<ProgressPayload>>>();

function emitWebEvent(eventName: string, payload: ProgressPayload) {
    const handlers = webListeners.get(eventName);
    if (!handlers) return;
    handlers.forEach((fn) => fn({ payload }));
}

export async function listenEvent(
    eventName: string,
    handler: ListenerFn<ProgressPayload>
): Promise<() => void> {
    if (isTauriRuntime) {
        return listen<ProgressPayload>(eventName, handler);
    }

    if (!webListeners.has(eventName)) {
        webListeners.set(eventName, new Set());
    }
    const set = webListeners.get(eventName)!;
    set.add(handler);
    return () => {
        set.delete(handler);
    };
}

export async function checkAppUpdate(): Promise<{
    version: string;
    body?: string | null;
    downloadAndInstall: () => Promise<void>;
} | null> {
    if (!isTauriRuntime) {
        console.warn('[Budpack Web Preview] Auto-updater disabled (requires Tauri desktop runtime).');
        return null;
    }
    return check();
}

export async function relaunchApp(): Promise<void> {
    if (!isTauriRuntime) return;
    await relaunch();
}

export async function selectExcelFile(): Promise<string | null> {
    if (isTauriRuntime) {
        const selected = await open({
            multiple: false,
            filters: [{ name: 'Excel', extensions: ['xlsx'] }],
        });
        return typeof selected === 'string' ? selected : null;
    }

    return new Promise((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
        input.style.display = 'none';
        document.body.appendChild(input);

        let settled = false;
        const cleanup = () => {
            if (input.parentNode) input.parentNode.removeChild(input);
        };

        input.addEventListener('change', () => {
            if (settled) return;
            settled = true;
            const file = input.files?.[0];
            cleanup();
            resolve(file ? file.name : null);
        });

        input.addEventListener('cancel', () => {
            if (settled) return;
            settled = true;
            cleanup();
            resolve(null);
        });

        input.click();
    });
}

// In-memory stub store for browser preview mode
const mockMissingByFile = new Map<string, MissingField[]>();

function getMockMissingFields(filePath: string): MissingField[] {
    if (!mockMissingByFile.has(filePath)) {
        mockMissingByFile.set(filePath, [
            {
                row_idx: 2,
                col_idx: 6,
                row_name: 'Blue Dream 3.5g Flower',
                field_name: 'NDC',
            },
            {
                row_idx: 3,
                col_idx: 8,
                row_name: 'Sour Diesel 1g Vape Cart',
                field_name: 'Expiration Date',
            },
            {
                row_idx: 5,
                col_idx: 5,
                row_name: 'Gelato Gummies 100mg',
                field_name: 'Lot/Batch ID',
            },
        ]);
    }
    return mockMissingByFile.get(filePath)!;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export async function invokeScanEmptyFields(filePath: string): Promise<MissingField[]> {
    if (isTauriRuntime) {
        return invoke<MissingField[]>('scan_empty_fields', { filePath });
    }
    console.warn('[Budpack Web Preview] Using in-memory stub for scan_empty_fields.');
    return [...getMockMissingFields(filePath)];
}

export async function invokeSaveEmptyFields(
    filePath: string,
    updates: FieldUpdate[]
): Promise<void> {
    if (isTauriRuntime) {
        await invoke('save_empty_fields', { filePath, updates });
        return;
    }
    console.warn('[Budpack Web Preview] Saving field updates to in-memory stub.');
    const existing = getMockMissingFields(filePath);
    const updatedKeys = new Set(updates.map((u) => `${u.row_idx}:${u.col_idx}`));
    mockMissingByFile.set(
        filePath,
        existing.filter((f) => !updatedKeys.has(`${f.row_idx}:${f.col_idx}`))
    );
}

export async function invokeStartImport(filePath: string, isBh: boolean): Promise<void> {
    if (isTauriRuntime) {
        await invoke('start_import', { filePath, isBh });
        return;
    }

    console.warn(
        `[Budpack Web Preview] Simulating import for "${filePath}" (use Lot# as Barcode: ${isBh}). Real SweedPOS automation requires Tauri desktop.`
    );
    const totalRows = 5;
    emitWebEvent('import-progress', {
        current: 0,
        total: 0,
        message: 'Reading Excel File...',
    });
    await sleep(350);

    for (let row = 1; row <= totalRows; row++) {
        emitWebEvent('import-progress', {
            current: row,
            total: totalRows,
            message: `Processing Row ${row}...`,
        });
        await sleep(450);
    }

    emitWebEvent('import-progress', {
        current: totalRows,
        total: totalRows,
        message: 'Import Complete!',
    });
}

export { confirm as tauriConfirm, message as tauriMessage };
