import { useState, useEffect, useCallback, useRef } from 'react';
import { isTauriRuntime } from '../tauriBridge';
import {
    checkSweedHistoryUrl,
    runHistoryExtraction,
    savePdfWithDialog,
    setWebSimulatedUrl,
} from '../history/bridge';
import { formatCents, formatQuantity } from '../history/money';
import { buildHistoryReport, getDefaultDateRange } from '../history/parser';
import {
    buildDefaultPdfFilename,
    generatePatientHistoryPdf,
} from '../history/pdfGenerator';
import { HISTORY_TIMINGS, SWEED_SELECTORS } from '../history/selectors';
import type { HistoryReportData, ReportMode, UrlCheckResult } from '../history/types';

interface PatientHistoryModalProps {
    onClose: () => void;
}

const PREVIEW_URL_OPTIONS = [
    {
        label: 'Purchase History',
        url: 'https://store.sweedpos.com/customers/12345?tab=purchase-history',
    },
    {
        label: 'Patient Info',
        url: 'https://store.sweedpos.com/customers/12345?tab=info',
    },
    {
        label: 'Inventory',
        url: 'https://store.sweedpos.com/inventory/purchases',
    },
    {
        label: 'Disconnected',
        url: null,
    },
] as const;

export default function PatientHistoryModal({ onClose }: PatientHistoryModalProps) {
    const defaults = getDefaultDateRange();
    const [startDate, setStartDate] = useState(defaults.startDate);
    const [endDate, setEndDate] = useState(defaults.endDate);
    const [reportMode, setReportMode] = useState<ReportMode>('de-identified');

    const [urlState, setUrlState] = useState<UrlCheckResult>({
        connected: false,
        url: '',
        isValid: false,
        error: 'Checking connected browser window...',
    });
    const [isCheckingInitial, setIsCheckingInitial] = useState(true);
    const [isExtracting, setIsExtracting] = useState(false);
    const [statusMessage, setStatusMessage] = useState('');
    const [errorMessage, setErrorMessage] = useState<string | null>(null);
    const [savedLabel, setSavedLabel] = useState<string | null>(null);
    const [lastReport, setLastReport] = useState<HistoryReportData | null>(null);
    const [lastPdfBytes, setLastPdfBytes] = useState<Uint8Array | null>(null);

    const isExtractingRef = useRef(false);
    isExtractingRef.current = isExtracting;

    const pollUrl = useCallback(async () => {
        // Do not lock UI during active extraction routine (allows transitional tab=info read)
        if (isExtractingRef.current) return;
        const result = await checkSweedHistoryUrl();
        setUrlState(result);
        setIsCheckingInitial(false);
    }, []);

    useEffect(() => {
        pollUrl();
        const interval = window.setInterval(pollUrl, HISTORY_TIMINGS.URL_POLL_INTERVAL_MS);
        return () => window.clearInterval(interval);
    }, [pollUrl]);

    const dateRangeError =
        startDate && endDate && startDate > endDate
            ? 'Start Date cannot be after End Date.'
            : !startDate || !endDate
              ? 'Please select both a Start Date and an End Date.'
              : null;

    const isUnlocked = urlState.connected && urlState.isValid;

    const handleExtractAndGenerate = async () => {
        if (!isUnlocked || dateRangeError || isExtracting) return;

        setErrorMessage(null);
        setSavedLabel(null);
        setLastReport(null);
        setLastPdfBytes(null);
        setIsExtracting(true);
        setStatusMessage('Starting extraction...');

        try {
            const payload = await runHistoryExtraction(
                { startDate, endDate, mode: reportMode },
                (msg) => setStatusMessage(msg)
            );

            setStatusMessage('Calculating totals and checking reconciliation...');
            const report = buildHistoryReport(payload, startDate, endDate, reportMode);

            if (report.totals.transactionCount === 0) {
                setLastReport(report);
                setErrorMessage(
                    'Zero dispensing records were found within the selected date range.'
                );
                setStatusMessage('No records found.');
                return;
            }

            setStatusMessage('Generating printable PDF report...');
            const pdfBytes = generatePatientHistoryPdf(report);
            setLastReport(report);
            setLastPdfBytes(pdfBytes);

            const defaultFilename = buildDefaultPdfFilename(report);
            const savedTarget = await savePdfWithDialog(defaultFilename, pdfBytes);
            if (savedTarget) {
                setSavedLabel(`Saved: ${savedTarget}`);
                setStatusMessage('Report saved successfully.');
            } else {
                setStatusMessage('Report ready (save canceled).');
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            setErrorMessage(msg);
            setStatusMessage('Extraction failed.');

            // Re-check URL immediately and revert to locked state if disconnected or navigated away
            const recheck = await checkSweedHistoryUrl();
            setUrlState(recheck);
        } finally {
            setIsExtracting(false);
        }
    };

    const handleSaveAgain = async () => {
        if (!lastReport || !lastPdfBytes) return;
        setErrorMessage(null);
        try {
            const defaultFilename = buildDefaultPdfFilename(lastReport);
            const savedTarget = await savePdfWithDialog(defaultFilename, lastPdfBytes);
            if (savedTarget) {
                setSavedLabel(`Saved: ${savedTarget}`);
            }
        } catch (err: unknown) {
            setErrorMessage(err instanceof Error ? err.message : String(err));
        }
    };

    const handlePreviewUrlChange = async (nextUrl: string | null) => {
        setWebSimulatedUrl(nextUrl);
        setErrorMessage(null);
        await pollUrl();
    };

    return (
        <div
            style={{
                position: 'fixed',
                top: 0,
                left: 0,
                width: '100vw',
                height: '100vh',
                backgroundColor: 'rgba(0,0,0,0.78)',
                backdropFilter: 'blur(4px)',
                display: 'flex',
                justifyContent: 'center',
                alignItems: 'center',
                zIndex: 9998,
                padding: '16px',
            }}
        >
            <div
                style={{
                    backgroundColor: '#1e1e1e',
                    padding: '28px 32px',
                    borderRadius: '12px',
                    width: '100%',
                    maxWidth: '640px',
                    maxHeight: '92vh',
                    overflowY: 'auto',
                    boxShadow: '0 20px 60px rgba(0,0,0,0.6)',
                    border: '1px solid #333',
                    color: '#e0e0e0',
                    textAlign: 'left',
                }}
            >
                {/* Header */}
                <div
                    style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'flex-start',
                        marginBottom: '18px',
                    }}
                >
                    <div>
                        <h2 style={{ margin: '0 0 4px 0', color: '#fff', fontSize: '20px', fontWeight: 700 }}>
                            Patient History Report
                        </h2>
                        <p style={{ margin: 0, color: '#888', fontSize: '13px' }}>
                            Extract dispensing history from Sweed and export a printable PDF
                        </p>
                    </div>
                    <button
                        className="pro-btn btn-outline"
                        onClick={onClose}
                        disabled={isExtracting}
                        aria-label="Close Patient History Report"
                        style={{ padding: '6px 12px', fontSize: '13px' }}
                    >
                        Close
                    </button>
                </div>

                {/* Gatekeeping Status Banner */}
                <div
                    style={{
                        padding: '12px 14px',
                        borderRadius: '8px',
                        marginBottom: '18px',
                        backgroundColor: '#151515',
                        border: `1px solid ${isUnlocked ? '#2f6f44' : '#8a5a2b'}`,
                        borderLeft: `4px solid ${isUnlocked ? '#3fb950' : '#d29922'}`,
                    }}
                >
                    <div
                        style={{
                            display: 'flex',
                            justifyContent: 'space-between',
                            alignItems: 'center',
                            marginBottom: '4px',
                        }}
                    >
                        <strong
                            style={{
                                fontSize: '13px',
                                color: isUnlocked ? '#3fb950' : '#f0b72f',
                            }}
                        >
                            {isCheckingInitial
                                ? 'Checking Connected Browser...'
                                : isUnlocked
                                  ? 'Connected: Purchase History Tab Detected'
                                  : !urlState.connected
                                    ? 'Browser Window Not Connected'
                                    : 'Locked: Wrong Page Active'}
                        </strong>
                        <span style={{ fontSize: '11px', color: '#777' }}>Polling every 2s</span>
                    </div>
                    {!isUnlocked && (
                        <p style={{ margin: 0, fontSize: '12.5px', color: '#ccc', lineHeight: 1.45 }}>
                            {urlState.error ||
                                `Please navigate to the patient's Purchase History tab (URL containing "${SWEED_SELECTORS.PURCHASE_HISTORY_URL_SUBSTRING}") to unlock report controls.`}
                        </p>
                    )}
                </div>

                {/* Web Preview Simulator (hidden inside real Tauri desktop runtime) */}
                {!isTauriRuntime && (
                    <div
                        style={{
                            marginBottom: '18px',
                            padding: '10px 12px',
                            borderRadius: '8px',
                            backgroundColor: '#181818',
                            border: '1px dashed #3a3a3a',
                        }}
                    >
                        <div style={{ fontSize: '11px', color: '#888', marginBottom: '8px' }}>
                            Web Preview: Simulate connected browser URL
                        </div>
                        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '6px' }}>
                            {PREVIEW_URL_OPTIONS.map((opt) => {
                                const active =
                                    opt.url === null
                                        ? !urlState.connected
                                        : urlState.connected && urlState.url === opt.url;
                                return (
                                    <button
                                        key={opt.label}
                                        type="button"
                                        className={`pro-btn ${active ? 'btn-primary' : 'btn-secondary'}`}
                                        onClick={() => handlePreviewUrlChange(opt.url)}
                                        disabled={isExtracting}
                                        style={{ padding: '5px 10px', fontSize: '11.5px' }}
                                    >
                                        {opt.label}
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                )}

                {/* Error Notice */}
                {errorMessage && (
                    <div
                        style={{
                            marginBottom: '16px',
                            padding: '12px 14px',
                            borderRadius: '8px',
                            backgroundColor: '#2a1a1a',
                            border: '1px solid #6b2b2b',
                            color: '#ff9492',
                            fontSize: '13px',
                            lineHeight: 1.45,
                        }}
                    >
                        {errorMessage}
                    </div>
                )}

                {/* Configuration Controls — Strictly gated until tab=purchase-history is confirmed */}
                {isUnlocked && (
                    <div>
                        {/* Date Range */}
                        <div
                            style={{
                                display: 'grid',
                                gridTemplateColumns: '1fr 1fr',
                                gap: '12px',
                                marginBottom: '14px',
                            }}
                        >
                            <div>
                                <label
                                    htmlFor="history-start-date"
                                    style={{ display: 'block', fontSize: '12px', color: '#aaa', marginBottom: '6px' }}
                                >
                                    Start Date (inclusive)
                                </label>
                                <input
                                    id="history-start-date"
                                    type="date"
                                    className="pro-input"
                                    value={startDate}
                                    max={endDate || undefined}
                                    disabled={isExtracting}
                                    onChange={(e) => setStartDate(e.target.value)}
                                    style={{ width: '100%', padding: '10px 12px', fontSize: '13.5px' }}
                                />
                            </div>
                            <div>
                                <label
                                    htmlFor="history-end-date"
                                    style={{ display: 'block', fontSize: '12px', color: '#aaa', marginBottom: '6px' }}
                                >
                                    End Date (inclusive)
                                </label>
                                <input
                                    id="history-end-date"
                                    type="date"
                                    className="pro-input"
                                    value={endDate}
                                    min={startDate || undefined}
                                    disabled={isExtracting}
                                    onChange={(e) => setEndDate(e.target.value)}
                                    style={{ width: '100%', padding: '10px 12px', fontSize: '13.5px' }}
                                />
                            </div>
                        </div>

                        {dateRangeError && (
                            <p style={{ margin: '0 0 12px 0', fontSize: '12.5px', color: '#ff6b6b' }}>
                                {dateRangeError}
                            </p>
                        )}

                        {/* Report Mode */}
                        <div style={{ marginBottom: '20px' }}>
                            <span style={{ display: 'block', fontSize: '12px', color: '#aaa', marginBottom: '8px' }}>
                                Report Mode
                            </span>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                                <label
                                    style={{
                                        display: 'flex',
                                        alignItems: 'flex-start',
                                        gap: '10px',
                                        padding: '10px 12px',
                                        borderRadius: '8px',
                                        backgroundColor: '#151515',
                                        border: `1px solid ${reportMode === 'de-identified' ? '#396cd8' : '#2a2a2a'}`,
                                        cursor: isExtracting ? 'not-allowed' : 'pointer',
                                    }}
                                >
                                    <input
                                        type="radio"
                                        name="reportMode"
                                        value="de-identified"
                                        checked={reportMode === 'de-identified'}
                                        disabled={isExtracting}
                                        onChange={() => setReportMode('de-identified')}
                                        style={{ marginTop: '3px', accentColor: '#396cd8' }}
                                    />
                                    <div>
                                        <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#fff' }}>
                                            De-identified purchase history
                                        </div>
                                        <div style={{ fontSize: '12px', color: '#888', marginTop: '2px' }}>
                                            Purchase dates, transaction #, store, quantity, tax paid, combined discounts, total due, and totals.
                                        </div>
                                    </div>
                                </label>

                                <label
                                    style={{
                                        display: 'flex',
                                        alignItems: 'flex-start',
                                        gap: '10px',
                                        padding: '10px 12px',
                                        borderRadius: '8px',
                                        backgroundColor: '#151515',
                                        border: `1px solid ${reportMode === 'complete' ? '#396cd8' : '#2a2a2a'}`,
                                        cursor: isExtracting ? 'not-allowed' : 'pointer',
                                    }}
                                >
                                    <input
                                        type="radio"
                                        name="reportMode"
                                        value="complete"
                                        checked={reportMode === 'complete'}
                                        disabled={isExtracting}
                                        onChange={() => setReportMode('complete')}
                                        style={{ marginTop: '3px', accentColor: '#396cd8' }}
                                    />
                                    <div>
                                        <div style={{ fontSize: '13.5px', fontWeight: 600, color: '#fff' }}>
                                            Complete History
                                        </div>
                                        <div style={{ fontSize: '12px', color: '#888', marginTop: '2px' }}>
                                            Expands every transaction for line-item product names, quantities, taxes, combined discounts, and parent-only totals.
                                        </div>
                                    </div>
                                </label>
                            </div>
                        </div>

                        {/* Actions */}
                        <div style={{ display: 'flex', gap: '10px', marginBottom: '16px' }}>
                            <button
                                className="pro-btn btn-primary"
                                onClick={handleExtractAndGenerate}
                                disabled={isExtracting || !!dateRangeError}
                                style={{ flex: 2, padding: '13px', fontSize: '14px' }}
                            >
                                {isExtracting ? 'EXTRACTING...' : 'GENERATE PDF REPORT'}
                            </button>
                            {lastPdfBytes && lastReport && (
                                <button
                                    className="pro-btn btn-secondary"
                                    onClick={handleSaveAgain}
                                    disabled={isExtracting}
                                    style={{ flex: 1, padding: '13px', fontSize: '13px' }}
                                >
                                    Save PDF Again
                                </button>
                            )}
                        </div>

                        {/* Progress / Status */}
                        {(isExtracting || statusMessage || savedLabel) && (
                            <div
                                style={{
                                    backgroundColor: '#151515',
                                    padding: '10px 14px',
                                    borderRadius: '8px',
                                    border: '1px solid #2a2a2a',
                                    fontSize: '12.5px',
                                    color: savedLabel ? '#3fb950' : '#bbb',
                                    marginBottom: lastReport ? '16px' : '0',
                                }}
                            >
                                {savedLabel || statusMessage}
                            </div>
                        )}

                        {/* Extracted Summary Preview */}
                        {lastReport && lastReport.totals.transactionCount > 0 && (
                            <div
                                style={{
                                    backgroundColor: '#151515',
                                    padding: '14px 16px',
                                    borderRadius: '8px',
                                    border: '1px solid #2a2a2a',
                                }}
                            >
                                <div
                                    style={{
                                        fontSize: '12px',
                                        color: '#888',
                                        marginBottom: '10px',
                                        fontWeight: 600,
                                        textTransform: 'uppercase',
                                        letterSpacing: '0.04em',
                                    }}
                                >
                                    Extracted Totals (Parent Summary Rows)
                                </div>
                                <div
                                    style={{
                                        display: 'grid',
                                        gridTemplateColumns: 'repeat(2, 1fr)',
                                        gap: '8px 16px',
                                        fontSize: '13px',
                                    }}
                                >
                                    <div>
                                        <span style={{ color: '#888' }}>Transactions: </span>
                                        <strong style={{ color: '#fff' }}>{lastReport.totals.transactionCount}</strong>
                                    </div>
                                    <div>
                                        <span style={{ color: '#888' }}>Total QTY: </span>
                                        <strong style={{ color: '#fff' }}>
                                            {formatQuantity(lastReport.totals.totalQtyThousandths)}
                                        </strong>
                                    </div>
                                    <div>
                                        <span style={{ color: '#888' }}>Total Tax Paid: </span>
                                        <strong style={{ color: '#fff' }}>
                                            {formatCents(lastReport.totals.totalTaxCents)}
                                        </strong>
                                    </div>
                                    <div>
                                        <span style={{ color: '#888' }}>Combined Discounts: </span>
                                        <strong style={{ color: '#fff' }}>
                                            {formatCents(lastReport.totals.totalCombinedDiscountCents)}
                                        </strong>
                                    </div>
                                    <div style={{ gridColumn: '1 / -1', borderTop: '1px solid #2a2a2a', paddingTop: '8px', marginTop: '2px' }}>
                                        <span style={{ color: '#aaa' }}>Total Due: </span>
                                        <strong style={{ color: '#396cd8', fontSize: '15px' }}>
                                            {formatCents(lastReport.totals.totalDueCents)}
                                        </strong>
                                    </div>
                                </div>

                                {lastReport.warnings.length > 0 && (
                                    <div
                                        style={{
                                            marginTop: '12px',
                                            paddingTop: '10px',
                                            borderTop: '1px solid #2a2a2a',
                                            fontSize: '12px',
                                            color: '#f0b72f',
                                        }}
                                    >
                                        <strong>
                                            Notes & Warnings ({lastReport.warnings.length}):
                                        </strong>
                                        <ul style={{ margin: '6px 0 0 18px', padding: 0 }}>
                                            {lastReport.warnings.slice(0, 5).map((w, idx) => (
                                                <li key={idx} style={{ marginBottom: '3px' }}>
                                                    {w}
                                                </li>
                                            ))}
                                        </ul>
                                    </div>
                                )}
                            </div>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
}
