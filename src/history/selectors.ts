/**
 * Centralized DOM selectors and URL constants for the SweedPOS Patient Purchase History workflow.
 * Update these constants here if the portal UI markup changes.
 */
export const SWEED_SELECTORS = {
    // URL gatekeeping substrings
    PURCHASE_HISTORY_URL_SUBSTRING: 'tab=purchase-history',
    INFO_TAB_URL_SUBSTRING: 'tab=info',

    // Navigation tabs
    INFO_TAB_BUTTON: 'button[aria-label="tabs-tab-info"]',
    PURCHASE_HISTORY_TAB_BUTTON: 'button[aria-label="tabs-tab-purchase-history"]',

    // Patient demographics inputs (on tab=info)
    FIRST_NAME_INPUT: 'input[data-id="portal:customer_field_first-name"]',
    LAST_NAME_INPUT: 'input[data-id="portal:customer_field_last-name"]',
    DOB_INPUT: 'input[data-id="portal:customer_date-field_date-of-birth"]',

    // Purchase history data table (on tab=purchase-history)
    DATA_TABLE: 'form table.rac-grid',
    HEADER_ROW: 'thead tr:first-child',
    HEADER_CELL: 'th',
    BODY_ROWS: 'tbody tr',
    BODY_CELL: 'td',

    // Expand-all toggle inside the table header (scoped to thead to avoid clicking row-level toggles)
    HEADER_EXPAND_ACTION: 'thead .rac-grid__expand-action',
    EXPAND_ICON_COLLAPSED_CLASS: 'rac-action-plus-square-regular-icon',
    EXPAND_ICON_EXPANDED_CLASS: 'rac-action-minus-square-regular-icon',
    EXPAND_ICON_SVG: 'svg',
    EXPAND_ICON_COLLAPSED_NAME: 'square-plus',
    EXPAND_ICON_EXPANDED_NAME: 'square-minus',

    // Pagination controls
    PAGINATION_TOOLBAR: '.rac-page-toolbar',
    PAGINATION_PAGES_TEXT: '.rac-toolbar__pages',
    NEXT_PAGE_BUTTON: '.rac-page-toolbar .rac-action-angle-right-icon',
    DISABLED_ICON_CLASS: 'rac-disabled-icon',
} as const;

/**
 * Normalized header text patterns used to resolve table column indices dynamically.
 */
export const COLUMN_HEADER_ALIASES = {
    date: ['date'],
    transaction: ['transaction'],
    store: ['id store', 'idstore', 'store'],
    product: ['product'],
    qty: ['qty', 'quantity'],
    taxes: ['taxes', 'tax'],
    subtotalDiscount: ['subtotal discount'],
    grandTotalDiscount: ['grand total discount'],
    promoDiscount: ['promo discount'],
    totalDue: ['total due'],
} as const;

/**
 * Default timing constants (ms) for portal interactions and polling.
 */
export const HISTORY_TIMINGS = {
    URL_POLL_INTERVAL_MS: 2000,
    EXPAND_WAIT_MS: 2000,
    TAB_SWITCH_WAIT_MS: 1200,
    PAGINATION_WAIT_MS: 1500,
    COMMAND_TIMEOUT_MS: 15000,
} as const;

export const DISPENSARY_HEADER_NAME = 'Zenleaf Virginia';
