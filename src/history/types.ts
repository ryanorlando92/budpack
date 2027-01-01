export type ReportMode = 'de-identified' | 'complete';

export interface PatientDemographics {
    firstName: string;
    lastName: string;
    fullName: string;
    dateOfBirth: string;
}

export interface RawScrapedRow {
    date: string;
    transaction: string;
    store: string;
    product: string;
    qty: string;
    taxes: string;
    subtotalDiscount: string;
    grandTotalDiscount: string;
    promoDiscount: string;
    totalDue: string;
}

export interface ParsedLineItem {
    date: string;
    dateIso: string;
    transaction: string;
    store: string;
    product: string;
    qtyThousandths: number;
    taxesCents: number;
    subtotalDiscountCents: number;
    grandTotalDiscountCents: number;
    promoDiscountCents: number;
    combinedDiscountCents: number;
    totalDueCents: number;
    hasNumericWarning: boolean;
}

export interface TransactionGroup {
    parent: ParsedLineItem;
    children: ParsedLineItem[];
}

export interface ReportTotals {
    transactionCount: number;
    lineItemCount: number;
    totalQtyThousandths: number;
    totalTaxCents: number;
    totalCombinedDiscountCents: number;
    totalDueCents: number;
}

export interface HistoryReportData {
    patient: PatientDemographics;
    startDate: string; // YYYY-MM-DD
    endDate: string;   // YYYY-MM-DD
    mode: ReportMode;
    generatedAt: string;
    groups: TransactionGroup[];
    displayRows: ParsedLineItem[];
    totals: ReportTotals;
    warnings: string[];
}

export interface RawExtractionPayload {
    patient: {
        firstName: string;
        lastName: string;
        dateOfBirth: string;
    };
    rows: RawScrapedRow[];
    pagesScraped: number;
    reachedEndEarly: boolean;
    warnings: string[];
}

export interface UrlCheckResult {
    connected: boolean;
    url: string;
    isValid: boolean;
    error?: string;
}

export interface ExtractionRequest {
    startDate: string; // YYYY-MM-DD
    endDate: string;   // YYYY-MM-DD
    mode: ReportMode;
}
