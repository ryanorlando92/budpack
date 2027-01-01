/**
 * Decimal-safe currency and quantity helpers using scaled integers
 * to eliminate IEEE-754 floating-point rounding drift.
 *
 * Currency values are represented as integer cents ($1.23 -> 123).
 * Quantity values are represented as integer thousandths (1.5 -> 1500).
 */

export interface ParseResult {
    value: number;
    valid: boolean;
    wasBlank: boolean;
}

/**
 * Parses currency strings such as "$105.00", "-$22.11", "($10.00)", "1,234.56",
 * "", "-", or "$0.00" into integer cents.
 */
export function parseCurrencyToCents(raw: string): ParseResult {
    const trimmed = (raw ?? '').trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '—' || trimmed === 'N/A') {
        return { value: 0, valid: true, wasBlank: true };
    }

    let isNegative = false;
    let normalized = trimmed;

    // Accounting parentheses indicate negative amount: ($10.00)
    if (normalized.startsWith('(') && normalized.endsWith(')')) {
        isNegative = true;
        normalized = normalized.slice(1, -1).trim();
    }

    // Remove currency symbols, commas, and spaces
    normalized = normalized.replace(/[$,\s]/g, '');

    if (normalized.startsWith('-')) {
        isNegative = true;
        normalized = normalized.slice(1);
    } else if (normalized.startsWith('+')) {
        normalized = normalized.slice(1);
    }

    if (normalized === '') {
        return { value: 0, valid: true, wasBlank: true };
    }

    // Accept integers or decimals (e.g. "12", "12.5", "12.50", "12.505")
    if (!/^\d+(\.\d+)?$/.test(normalized)) {
        return { value: 0, valid: false, wasBlank: false };
    }

    const [wholePart, fracPartRaw = ''] = normalized.split('.');
    const paddedFrac = (fracPartRaw + '000').slice(0, 3);
    let cents = Number(wholePart) * 100 + Number(paddedFrac.slice(0, 2));

    // Half-up rounding if there is a 3rd+ decimal digit
    if (Number(paddedFrac[2]) >= 5) {
        cents += 1;
    }

    if (!Number.isSafeInteger(cents)) {
        return { value: 0, valid: false, wasBlank: false };
    }

    return {
        value: isNegative ? -cents : cents,
        valid: true,
        wasBlank: false,
    };
}

/**
 * Formats integer cents as a localized USD currency string (e.g., -2211 -> "-$22.11").
 */
export function formatCents(cents: number): string {
    const abs = Math.abs(cents);
    const dollars = Math.floor(abs / 100);
    const rem = String(abs % 100).padStart(2, '0');
    const formattedDollars = dollars.toLocaleString('en-US');
    return `${cents < 0 ? '-' : ''}$${formattedDollars}.${rem}`;
}

/**
 * Parses quantity strings (including negatives for returns/reversals) into integer thousandths.
 */
export function parseQuantityToThousandths(raw: string): ParseResult {
    const trimmed = (raw ?? '').trim();
    if (trimmed === '' || trimmed === '-' || trimmed === '—') {
        return { value: 0, valid: true, wasBlank: true };
    }

    let isNegative = false;
    let normalized = trimmed.replace(/[,\s]/g, '');

    if (normalized.startsWith('(') && normalized.endsWith(')')) {
        isNegative = true;
        normalized = normalized.slice(1, -1).trim();
    }

    if (normalized.startsWith('-')) {
        isNegative = true;
        normalized = normalized.slice(1);
    } else if (normalized.startsWith('+')) {
        normalized = normalized.slice(1);
    }

    if (!/^\d+(\.\d+)?$/.test(normalized)) {
        return { value: 0, valid: false, wasBlank: false };
    }

    const [wholePart, fracPartRaw = ''] = normalized.split('.');
    const paddedFrac = (fracPartRaw + '0000').slice(0, 4);
    let thousandths = Number(wholePart) * 1000 + Number(paddedFrac.slice(0, 3));
    if (Number(paddedFrac[3]) >= 5) {
        thousandths += 1;
    }

    if (!Number.isSafeInteger(thousandths)) {
        return { value: 0, valid: false, wasBlank: false };
    }

    return {
        value: isNegative ? -thousandths : thousandths,
        valid: true,
        wasBlank: false,
    };
}

/**
 * Formats integer thousandths back into a clean decimal string (e.g., 2000 -> "2", 1500 -> "1.5").
 */
export function formatQuantity(thousandths: number): string {
    if (thousandths % 1000 === 0) {
        return String(thousandths / 1000);
    }
    const sign = thousandths < 0 ? '-' : '';
    const abs = Math.abs(thousandths);
    const whole = Math.floor(abs / 1000);
    const frac = String(abs % 1000).padStart(3, '0').replace(/0+$/, '');
    return `${sign}${whole}.${frac}`;
}
