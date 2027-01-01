import {
    parseCurrencyToCents,
    parseQuantityToThousandths,
    formatCents,
    formatQuantity,
} from './money';
import type {
    HistoryReportData,
    ParsedLineItem,
    RawExtractionPayload,
    RawScrapedRow,
    ReportMode,
    ReportTotals,
    TransactionGroup,
} from './types';

/**
 * Returns default inclusive date range: Jan 1 through Dec 31 of the current year.
 */
export function getDefaultDateRange(): { startDate: string; endDate: string } {
    const year = new Date().getFullYear();
    return {
        startDate: `${year}-01-01`,
        endDate: `${year}-12-31`,
    };
}

/**
 * Parses Sweed purchase history dates (e.g., "12-26-2026 12:20 PM") or "mm-dd-yyyy"
 * or ISO "YYYY-MM-DD" into a comparable ISO calendar date string "YYYY-MM-DD".
 */
export function parsePortalDateToIso(raw: string): string | null {
    const trimmed = (raw ?? '').trim();
    if (!trimmed) return null;

    // Match MM-DD-YYYY or MM/DD/YYYY with optional trailing time ("12-26-2026 12:20 PM")
    const mdyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})\b/);
    if (mdyMatch) {
        const month = mdyMatch[1].padStart(2, '0');
        const day = mdyMatch[2].padStart(2, '0');
        const year = mdyMatch[3];
        const mNum = Number(month);
        const dNum = Number(day);
        if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
            return `${year}-${month}-${day}`;
        }
        return null;
    }

    // Match ISO YYYY-MM-DD with optional trailing time
    const isoMatch = trimmed.match(/^(\d{4})-(\d{1,2})-(\d{1,2})\b/);
    if (isoMatch) {
        const year = isoMatch[1];
        const month = isoMatch[2].padStart(2, '0');
        const day = isoMatch[3].padStart(2, '0');
        const mNum = Number(month);
        const dNum = Number(day);
        if (mNum >= 1 && mNum <= 12 && dNum >= 1 && dNum <= 31) {
            return `${year}-${month}-${day}`;
        }
    }

    return null;
}

/**
 * Formats an ISO date "YYYY-MM-DD" as "MM-DD-YYYY" for display in the report header.
 */
export function formatIsoDateDisplay(isoDate: string): string {
    const match = isoDate.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!match) return isoDate;
    return `${match[2]}-${match[3]}-${match[1]}`;
}

/**
 * Cleans multi-line store labels (e.g. "#629\nZen Leaf Williamsburg" -> "#629 Zen Leaf Williamsburg").
 */
function normalizeWhitespace(value: string): string {
    return (value ?? '').replace(/\s+/g, ' ').trim();
}

/**
 * Determines whether a scraped table row is a parent (summary) row or a child (line-item) row.
 * Parent rows have populated Date, Transaction, or Id Store cells; child rows have all three blank.
 */
function isParentRow(row: RawScrapedRow): boolean {
    return (
        normalizeWhitespace(row.date) !== '' ||
        normalizeWhitespace(row.transaction) !== '' ||
        normalizeWhitespace(row.store) !== ''
    );
}

/**
 * Parses a single raw row into decimal-safe integer units, recording any non-numeric cell warnings.
 */
function parseRow(
    row: RawScrapedRow,
    inheritedDate: string,
    inheritedDateIso: string,
    inheritedTransaction: string,
    inheritedStore: string,
    warnings: string[],
    rowLabel: string
): ParsedLineItem {
    let hasNumericWarning = false;

    const qtyRes = parseQuantityToThousandths(row.qty);
    const taxRes = parseCurrencyToCents(row.taxes);
    const subDiscRes = parseCurrencyToCents(row.subtotalDiscount);
    const grandDiscRes = parseCurrencyToCents(row.grandTotalDiscount);
    const promoDiscRes = parseCurrencyToCents(row.promoDiscount);
    const totalDueRes = parseCurrencyToCents(row.totalDue);

    const checkNumeric = (label: string, rawVal: string, valid: boolean) => {
        if (!valid) {
            hasNumericWarning = true;
            warnings.push(
                `${rowLabel}: non-numeric value "${rawVal.trim()}" in ${label} (treated as 0).`
            );
        }
    };

    checkNumeric('QTY', row.qty, qtyRes.valid);
    checkNumeric('Taxes', row.taxes, taxRes.valid);
    checkNumeric('Subtotal discount', row.subtotalDiscount, subDiscRes.valid);
    checkNumeric('Grand total discount', row.grandTotalDiscount, grandDiscRes.valid);
    checkNumeric('Promo discount', row.promoDiscount, promoDiscRes.valid);
    checkNumeric('Total due', row.totalDue, totalDueRes.valid);

    const combinedDiscountCents =
        subDiscRes.value + grandDiscRes.value + promoDiscRes.value;

    const rawDate = normalizeWhitespace(row.date);
    const parsedDateIso = parsePortalDateToIso(rawDate);

    return {
        date: rawDate || inheritedDate,
        dateIso: parsedDateIso || inheritedDateIso,
        transaction: normalizeWhitespace(row.transaction) || inheritedTransaction,
        store: normalizeWhitespace(row.store) || inheritedStore,
        product: normalizeWhitespace(row.product),
        qtyThousandths: qtyRes.value,
        taxesCents: taxRes.value,
        subtotalDiscountCents: subDiscRes.value,
        grandTotalDiscountCents: grandDiscRes.value,
        promoDiscountCents: promoDiscRes.value,
        combinedDiscountCents,
        totalDueCents: totalDueRes.value,
        hasNumericWarning,
    };
}

/**
 * Core processing pipeline:
 * 1. Groups sequential parent + child rows BEFORE filtering so child rows inherit parent dates.
 * 2. Filters transaction groups inclusively by parent row Date (startDate <= date <= endDate).
 * 3. Aggregates grand totals strictly from PARENT (summary) rows only to prevent double-counting.
 * 4. Builds display rows: parent rows for De-identified mode; child line items for Complete History mode.
 * 5. Runs a reconciliation sanity check when child rows exist, surfacing warnings on divergence.
 */
export function buildHistoryReport(
    payload: RawExtractionPayload,
    startDate: string,
    endDate: string,
    mode: ReportMode
): HistoryReportData {
    const warnings: string[] = [...payload.warnings];

    // Step 1: Group rows sequentially from top to bottom BEFORE filtering
    const allGroups: TransactionGroup[] = [];
    let currentGroup: TransactionGroup | null = null;

    for (let i = 0; i < payload.rows.length; i++) {
        const raw = payload.rows[i];
        const parentCheck = isParentRow(raw);

        if (parentCheck) {
            const rawDate = normalizeWhitespace(raw.date);
            const dateIso = parsePortalDateToIso(rawDate) ?? '';
            if (rawDate && !dateIso) {
                warnings.push(
                    `Row ${i + 1} (${normalizeWhitespace(raw.transaction) || 'unknown txn'}): unrecognized date format "${rawDate}".`
                );
            }
            const parsedParent = parseRow(
                raw,
                rawDate,
                dateIso,
                normalizeWhitespace(raw.transaction),
                normalizeWhitespace(raw.store),
                warnings,
                `Transaction ${normalizeWhitespace(raw.transaction) || `#${i + 1}`}`
            );
            currentGroup = { parent: parsedParent, children: [] };
            allGroups.push(currentGroup);
        } else if (currentGroup) {
            // Child (line-item) row: inherits parent's Date, Transaction, and Store
            const hasAnyContent =
                normalizeWhitespace(raw.product) !== '' ||
                normalizeWhitespace(raw.qty) !== '' ||
                normalizeWhitespace(raw.totalDue) !== '' ||
                normalizeWhitespace(raw.taxes) !== '';

            if (!hasAnyContent) continue;

            const parsedChild = parseRow(
                raw,
                currentGroup.parent.date,
                currentGroup.parent.dateIso,
                currentGroup.parent.transaction,
                currentGroup.parent.store,
                warnings,
                `Line item under ${currentGroup.parent.transaction || 'unknown txn'}`
            );
            currentGroup.children.push(parsedChild);
        } else {
            warnings.push(
                `Orphan line-item row ${i + 1} encountered before any parent transaction row; skipped.`
            );
        }
    }

    // Step 2: Filter strictly by parent row's date (inclusive)
    const filteredGroups: TransactionGroup[] = [];
    for (const group of allGroups) {
        const dIso = group.parent.dateIso;
        if (!dIso) {
            warnings.push(
                `Transaction ${group.parent.transaction || '(no #)'} skipped due to missing/invalid date.`
            );
            continue;
        }
        if (dIso < startDate) {
            // Reverse chronological ordering: safe to stop if confirmed descending
            continue;
        }
        if (dIso > endDate) {
            continue;
        }
        filteredGroups.push(group);
    }

    // Step 3: Aggregate totals from PARENT (summary) rows ONLY (never add child rows!)
    const totals: ReportTotals = {
        transactionCount: filteredGroups.length,
        lineItemCount: 0,
        totalQtyThousandths: 0,
        totalTaxCents: 0,
        totalCombinedDiscountCents: 0,
        totalDueCents: 0,
    };

    const displayRows: ParsedLineItem[] = [];

    for (const group of filteredGroups) {
        const p = group.parent;
        totals.totalQtyThousandths += p.qtyThousandths;
        totals.totalTaxCents += p.taxesCents;
        totals.totalCombinedDiscountCents += p.combinedDiscountCents;
        totals.totalDueCents += p.totalDueCents;

        // Step 4: Reconciliation sanity check when child rows are present
        if (group.children.length > 0) {
            let childQty = 0;
            let childTax = 0;
            let childCombinedDisc = 0;
            let childTotalDue = 0;

            for (const c of group.children) {
                childQty += c.qtyThousandths;
                childTax += c.taxesCents;
                childCombinedDisc += c.combinedDiscountCents;
                childTotalDue += c.totalDueCents;
            }

            const qtyDiff = Math.abs(childQty - p.qtyThousandths);
            const taxDiff = Math.abs(childTax - p.taxesCents);
            const discDiff = Math.abs(childCombinedDisc - p.combinedDiscountCents);
            const dueDiff = Math.abs(childTotalDue - p.totalDueCents);

            if (qtyDiff > 0 || taxDiff > 1 || discDiff > 1 || dueDiff > 1) {
                const diffs: string[] = [];
                if (qtyDiff > 0) {
                    diffs.push(
                        `QTY (items: ${formatQuantity(childQty)}, parent: ${formatQuantity(p.qtyThousandths)})`
                    );
                }
                if (taxDiff > 1) {
                    diffs.push(
                        `Taxes (items: ${formatCents(childTax)}, parent: ${formatCents(p.taxesCents)})`
                    );
                }
                if (discDiff > 1) {
                    diffs.push(
                        `Discounts (items: ${formatCents(childCombinedDisc)}, parent: ${formatCents(p.combinedDiscountCents)})`
                    );
                }
                if (dueDiff > 1) {
                    diffs.push(
                        `Total Due (items: ${formatCents(childTotalDue)}, parent: ${formatCents(p.totalDueCents)})`
                    );
                }
                warnings.push(
                    `Reconciliation warning for ${p.transaction || p.date}: ${diffs.join(', ')}. Totals use parent summary row only.`
                );
            }
        }

        // Step 5: Display rows separated strictly from aggregation
        if (mode === 'complete') {
            if (group.children.length > 0) {
                for (const child of group.children) {
                    displayRows.push(child);
                }
                totals.lineItemCount += group.children.length;
            } else {
                // Transaction had no expanded child rows (e.g., portal did not expand or single collapsed row)
                displayRows.push({
                    ...p,
                    product: p.product || '(No line-item detail expanded)',
                });
                totals.lineItemCount += 1;
            }
        } else {
            displayRows.push(p);
            totals.lineItemCount += 1;
        }
    }

    const firstName = normalizeWhitespace(payload.patient.firstName);
    const lastName = normalizeWhitespace(payload.patient.lastName);
    const fullName = [firstName, lastName].filter(Boolean).join(' ') || 'Unknown Patient';
    const dateOfBirth = normalizeWhitespace(payload.patient.dateOfBirth) || 'Not Provided';

    return {
        patient: {
            firstName,
            lastName,
            fullName,
            dateOfBirth,
        },
        startDate,
        endDate,
        mode,
        generatedAt: new Date().toLocaleString('en-US', {
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
        }),
        groups: filteredGroups,
        displayRows,
        totals,
        warnings,
    };
}
