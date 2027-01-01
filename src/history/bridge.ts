import { invoke } from '@tauri-apps/api/core';
import { save } from '@tauri-apps/plugin-dialog';
import { COLUMN_HEADER_ALIASES, HISTORY_TIMINGS, SWEED_SELECTORS } from './selectors';
import type {
    ExtractionRequest,
    RawExtractionPayload,
    UrlCheckResult,
} from './types';

export async function checkSweedHistoryUrl(): Promise<UrlCheckResult> {

    try {
        const url = await invoke<string>('get_sweed_url');
        const isValid = url.includes(SWEED_SELECTORS.PURCHASE_HISTORY_URL_SUBSTRING);
        return {
            connected: true,
            url,
            isValid,
            error: isValid
                ? undefined
                : `Navigate to the patient's Purchase History tab (URL must contain "${SWEED_SELECTORS.PURCHASE_HISTORY_URL_SUBSTRING}").`,
        };
    } catch (err: unknown) {
        return {
            connected: false,
            url: '',
            isValid: false,
            error: String(err),
        };
    }
}

export async function runHistoryExtraction(
    request: ExtractionRequest,
    onProgress?: (msg: string) => void
): Promise<RawExtractionPayload> {
    const expandComplete = request.mode === 'complete';

    onProgress?.('Extracting patient demographics and purchase history...');
    const payload = await invoke<RawExtractionPayload>('extract_patient_history', {
        startDate: request.startDate,
        endDate: request.endDate,
        expandComplete,
        selectors: {
            purchaseHistoryUrlSubstring: SWEED_SELECTORS.PURCHASE_HISTORY_URL_SUBSTRING,
            infoTabUrlSubstring: SWEED_SELECTORS.INFO_TAB_URL_SUBSTRING,
            infoTabButton: SWEED_SELECTORS.INFO_TAB_BUTTON,
            purchaseHistoryTabButton: SWEED_SELECTORS.PURCHASE_HISTORY_TAB_BUTTON,
            firstNameInput: SWEED_SELECTORS.FIRST_NAME_INPUT,
            lastNameInput: SWEED_SELECTORS.LAST_NAME_INPUT,
            dobInput: SWEED_SELECTORS.DOB_INPUT,
            dataTable: SWEED_SELECTORS.DATA_TABLE,
            headerRow: SWEED_SELECTORS.HEADER_ROW,
            headerCell: SWEED_SELECTORS.HEADER_CELL,
            bodyRows: SWEED_SELECTORS.BODY_ROWS,
            bodyCell: SWEED_SELECTORS.BODY_CELL,
            headerExpandAction: SWEED_SELECTORS.HEADER_EXPAND_ACTION,
            expandIconExpandedClass: SWEED_SELECTORS.EXPAND_ICON_EXPANDED_CLASS,
            expandIconSvg: SWEED_SELECTORS.EXPAND_ICON_SVG,
            expandIconExpandedName: SWEED_SELECTORS.EXPAND_ICON_EXPANDED_NAME,
            paginationToolbar: SWEED_SELECTORS.PAGINATION_TOOLBAR,
            paginationPagesText: SWEED_SELECTORS.PAGINATION_PAGES_TEXT,
            nextPageButton: SWEED_SELECTORS.NEXT_PAGE_BUTTON,
            disabledIconClass: SWEED_SELECTORS.DISABLED_ICON_CLASS,
            columnAliases: COLUMN_HEADER_ALIASES,
            expandWaitMs: HISTORY_TIMINGS.EXPAND_WAIT_MS,
            tabSwitchWaitMs: HISTORY_TIMINGS.TAB_SWITCH_WAIT_MS,
            paginationWaitMs: HISTORY_TIMINGS.PAGINATION_WAIT_MS,
            commandTimeoutMs: HISTORY_TIMINGS.COMMAND_TIMEOUT_MS,
        },
    });
    return payload;
}

/**
 * Prompts the user with a Save As dialog and saves PDF bytes.
 * Returns the saved path/filename, or null if the user canceled.
 */
export async function savePdfWithDialog(
    defaultFilename: string,
    pdfBytes: Uint8Array
): Promise<string | null> {
    const targetPath = await save({
        defaultPath: defaultFilename,
        filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!targetPath) return null;
    await invoke('save_pdf_bytes', {
        filePath: targetPath,
        data: Array.from(pdfBytes),
    });
    return targetPath;
}
