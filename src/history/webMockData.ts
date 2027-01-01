import type { RawExtractionPayload, RawScrapedRow } from './types';

/**
 * Sample in-memory extraction dataset matching the SweedPOS rac-grid structure
 * (with fictional patient demographics) so the full parser, double-counting protection,
 * reconciliation check, and PDF export can be verified inside the web preview.
 */
export function buildWebPreviewExtraction(expandComplete: boolean): RawExtractionPayload {
    const rows: RawScrapedRow[] = [];

    const pushGroup = (parent: RawScrapedRow, children: RawScrapedRow[]) => {
        rows.push(parent);
        if (expandComplete) {
            rows.push(...children);
        }
    };

    pushGroup(
        {
            date: '12-29-2026 12:13 PM',
            transaction: '#112885728',
            store: '#629 Zen Leaf Williamsburg',
            product: '',
            qty: '2',
            taxes: '$0.00',
            subtotalDiscount: '$0.00',
            grandTotalDiscount: '$0.00',
            promoDiscount: '-$22.11',
            totalDue: '$105.00',
        },
        [
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Savvy Flower 3.5g - Blue Dream',
                qty: '1',
                taxes: '$0.00',
                subtotalDiscount: '$0.00',
                grandTotalDiscount: '$0.00',
                promoDiscount: '-$12.11',
                totalDue: '$55.00',
            },
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Verano Reserve 1g Vape - Gelato',
                qty: '1',
                taxes: '$0.00',
                subtotalDiscount: '$0.00',
                grandTotalDiscount: '$0.00',
                promoDiscount: '-$10.00',
                totalDue: '$50.00',
            },
        ]
    );

    pushGroup(
        {
            date: '12-15-2026 10:02 AM',
            transaction: '#111742687',
            store: '#629 Zen Leaf Williamsburg',
            product: '',
            qty: '2',
            taxes: '$0.00',
            subtotalDiscount: '$0.00',
            grandTotalDiscount: '$0.00',
            promoDiscount: '-$10.65',
            totalDue: '$126.35',
        },
        [
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Essence Flower 7g - Sunshine OG',
                qty: '2',
                taxes: '$0.00',
                subtotalDiscount: '$0.00',
                grandTotalDiscount: '$0.00',
                promoDiscount: '-$10.65',
                totalDue: '$126.35',
            },
        ]
    );

    pushGroup(
        {
            date: '12-12-2026 10:28 AM',
            transaction: '#111517226',
            store: '#629 Zen Leaf Williamsburg',
            product: '',
            qty: '2',
            taxes: '$0.20',
            subtotalDiscount: '$0.00',
            grandTotalDiscount: '$0.00',
            promoDiscount: '$0.00',
            totalDue: '$64.00',
        },
        [
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Encore Edibles 100mg - Concord Grape',
                qty: '1',
                taxes: '$0.10',
                subtotalDiscount: '$0.00',
                grandTotalDiscount: '$0.00',
                promoDiscount: '$0.00',
                totalDue: '$24.00',
            },
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Avexia Relief Balm 100mg',
                qty: '1',
                taxes: '$0.10',
                subtotalDiscount: '$0.00',
                grandTotalDiscount: '$0.00',
                promoDiscount: '$0.00',
                totalDue: '$40.00',
            },
        ]
    );

    // Return / negative adjustment example
    pushGroup(
        {
            date: '11-23-2026 12:31 PM',
            transaction: '#109860098',
            store: '#629 Zen Leaf Williamsburg',
            product: '',
            qty: '-1',
            taxes: '-$0.19',
            subtotalDiscount: '$0.00',
            grandTotalDiscount: '$0.00',
            promoDiscount: '$0.00',
            totalDue: '-$25.00',
        },
        [
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Return: Defective Cart 0.5g',
                qty: '-1',
                taxes: '-$0.19',
                subtotalDiscount: '$0.00',
                grandTotalDiscount: '$0.00',
                promoDiscount: '$0.00',
                totalDue: '-$25.00',
            },
        ]
    );

    pushGroup(
        {
            date: '10-12-2026 11:10 AM',
            transaction: '#106325100',
            store: '#629 Zen Leaf Williamsburg',
            product: '',
            qty: '2',
            taxes: '$0.00',
            subtotalDiscount: '-$5.00',
            grandTotalDiscount: '$0.00',
            promoDiscount: '-$15.50',
            totalDue: '$96.00',
        },
        [
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Triple Seven Flower 3.5g - Motorbreath',
                qty: '1',
                taxes: '$0.00',
                subtotalDiscount: '-$2.50',
                grandTotalDiscount: '$0.00',
                promoDiscount: '-$7.50',
                totalDue: '$48.00',
            },
            {
                date: '',
                transaction: '',
                store: '',
                product: 'Gummiez 100mg - Watermelon',
                qty: '1',
                taxes: '$0.00',
                subtotalDiscount: '-$2.50',
                grandTotalDiscount: '$0.00',
                promoDiscount: '-$8.00',
                totalDue: '$48.00',
            },
        ]
    );

    return {
        patient: {
            firstName: 'Sample',
            lastName: 'Patient',
            dateOfBirth: '01-15-1985',
        },
        rows,
        pagesScraped: 2,
        reachedEndEarly: true,
        warnings: [],
    };
}
