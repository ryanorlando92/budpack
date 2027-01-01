## Objective
Add a new feature, accessible from a button on the main page, that extracts patient dispensing history for a user-selected date range from an already-connected browser window and generates a printable PDF report.

## Tech Stack & Integration Context
- **Application stack & existing patterns:** tauri v2, typescript, react
- **Browser connection mechanism:** found in main.rs
- **PDF generation library:** anything tauri v2 compatible 

## Functional Requirements

### 1. Entry Point & Strict Page Gatekeeping
- Add a button labeled `Patient History Report` on the main page to open this feature's interface.
- On launch (and while the interface is open), check the connected browser window's active URL.
- **Valid page condition:** The URL contains the substring `tab=purchase-history`.
- **Gatekeeping rule:** Until the active browser tab is on a URL containing `tab=purchase-history`, disable or hide all date inputs, report options, and action buttons so the user cannot proceed. Display a clear status prompt instructing them to navigate to the patient's Purchase History tab (and update status via a 2s polling interval).
- If the browser disconnects or the user navigates away from `tab=purchase-history` before extraction finishes, halt gracefully and revert to the locked state with a clear error message.

### 2. User Configuration Controls (Enabled Only on Valid Page)
Once the valid URL is confirmed, expose:
- **Start Date** and **End Date** selectors (report will be inclusive of the selected dates, default values should be january 1st thru december 31st of the current year, include validation preventing Start > End).
- **Report Mode** selector with two options:
  1. **De-identified purchase history:** show only dates of purchases, transaction #, store, quantity, tax paid and total due and totals for the date range.
  2. **Complete History:** Extracts line-item dispensing history including date, transaction #, Product Name, store, quantity, Tax Paid, and Combined Discounts (sum of the three discount columns), plus totals. 

### 3. Browser Data Extraction & DOM Workflow
1. **Extract Patient Demographics:** Read the patient's **Name** and **Date of Birth** by clicking the button element with aria-label=`tabs-tab-info` and finding the inputs with data-id="portal:customer_field_first-name" data-id="portal:customer_field_last-name" and data-id="portal:customer_date-field_date-of-birth" - navigating to this page will change the substring of the url to "tab=info", this should be allowed as part of the extraction routine. to return to the history tab and continue with extraction, click the button with aria-label="tabs-tab-purchase-history"
2. **Expand Complete Data (when required for complete history mode):** Click the header plus-sign element located inside the table header `div` with class:
   `rac-grid__expand-action`
   Wait for the expansion network request/DOM update to finish before scraping, a 2 second delay should be fine.
3. **Read the Data Table:** Locate the table inside the `<form>` element 
4. **Filter & Aggregate:**
   - Parse rows and filter strictly to the selected Start Date through End Date range, transactions are in reverse chronological order so we can stop reading rows after the date is older than the specified start date
   - Handle pagination by clicking the div with class class="rac-action-angle-right-icon" 
   - Map columns accurately: Date, Transaction, Id Store, Product, QTY, Taxes, the three discount columns (subtotal discount, grand total discount, and promo discount), and Total Due.
   - Normalize currency strings (symbols, commas, blanks, `$0.00`) using decimal-safe arithmetic to avoid floating-point rounding drift.
   - Handle reversals, returns, or negative values by including as negative amounts.
   
### Table Structure: Parent (Summary) Rows vs. Child (Line-Item) Rows
Expanding the grid renders each transaction across multiple `<tr>` rows inside the same table (rather than nesting a separate sub-table):

- **Parent (summary) row:** The **first row** of a transaction group. It is the **only** row populated with `Date`, `Transaction`, and `Id Store`, and it holds the pre-calculated **transaction-level totals** for `Quantity`, the three discount columns, and `Total Due`.
- **Child (line-item) rows:** The subsequent rows belonging to that same transaction. Their `Date`, `Transaction`, and `Id Store` cells are **blank/empty**. These rows hold the individual `Product` name and per-line-item `Quantity`, discounts, and `Total Due`.

### Parsing, Filtering & Aggregation Rules (Prevent Double-Counting)
1. **Group before filtering:** Walk the table sequentially from top to bottom. Whenever a row has a populated `Date` / `Transaction` / `Id Store`, start a new transaction group; attach every following row with blank `Date` / `Transaction` / `Id Store` cells to that current transaction group so sub-rows inherit the parent's `Date` for date-range filtering.
2. **Filter by parent date:** Include or exclude each transaction group as a whole based on the **parent row's `Date`** falling within the selected Start Date through End Date.
3. **Avoid double-counting in totals:** Do **not** sum every `<tr>` in the table. Calculate the report's grand totals (**Total Quantity, Total Combined Discounts, Total Due**, and Tax if applicable) by summing **parent (summary) rows only**—never add child line-item rows into the parent totals.
4. **Display vs. aggregation in Complete History mode:** Display the individual **child rows** for product-level detail (product name, line-item quantity, discounts, and total due) while keeping parent-row totals strictly separate from line-item rows (excluded from the line-item list and used solely for the report totals).
5. **Reconciliation sanity check:** When child rows are present, optionally verify that the sum of child quantities/amounts matches the parent row; surface a warning if they diverge rather than silently adding both.

### 4. Printable PDF Output
Generate a clean, print-ready PDF containing:
 **Header:** Patient Name, Date of Birth, selected date range, report generation timestamp, and "Zenleaf Virginia"
- **Body:** Formatted table of dispensing records in the date range with repeating column headers across page breaks, showing date, transaction #, Product Name(only if complete history is selected), QTY, Taxes, Combined Discounts (sum of the 3 discount columns), and Total Due.
- **Totals Section:** Clear summary totals for:
  - Total Tax Paid
  - Total Combined Discounts (all 3 discount types combined)
  - Total Due
- **Delivery:** Save As dialog

## Error Handling & Edge Cases
- No connected browser window
- Required selectors missing or changed on the page (surface an actionable error rather than returning `$0.00` silently).
- Zero dispensing records found within the selected date range.
- Missing or non-numeric cells inside tax, discount, or total due columns.
- In-memory handling only where possible: avoid logging patient Name/DOB or writing raw scraped HTML to disk/console logs.

## Constraints & Output Expectations
- Before writing code, briefly summarize your assumptions and list any missing DOM details that require confirmation.
- Follow existing repository conventions, keep DOM selectors centralized in constants (for easy maintenance if the portal UI updates), and keep scraping, calculation, and PDF rendering cleanly separated.

## clarifications
pagination: the nav bar html is <div class="rac-page-toolbar"><div class="rac-toolbar__content"><div class="rac-icon rac-action-icon rac-action-angle-double-left-icon rac-disabled-icon rac-toolbar__icon"><svg aria-hidden="true" focusable="false" data-prefix="fas" data-icon="angles-left" class="svg-inline--fa fa-angles-left " role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M41.4 233.4c-12.5 12.5-12.5 32.8 0 45.3l160 160c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L109.3 256 246.6 118.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0l-160 160zm352-160l-160 160c-12.5 12.5-12.5 32.8 0 45.3l160 160c12.5 12.5 32.8 12.5 45.3 0s12.5-32.8 0-45.3L301.3 256 438.6 118.6c12.5-12.5 12.5-32.8 0-45.3s-32.8-12.5-45.3 0z"></path></svg></div><div class="rac-toolbar__pages">1-50 of 68</div><div class="rac-icon rac-action-icon rac-action-angle-right-icon rac-toolbar__icon"><svg aria-hidden="true" focusable="false" data-prefix="fas" data-icon="angle-right" class="svg-inline--fa fa-angle-right " role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 512"><path fill="currentColor" d="M278.6 233.4c12.5 12.5 12.5 32.8 0 45.3l-160 160c-12.5 12.5-32.8 12.5-45.3 0s-12.5-32.8 0-45.3L210.7 256 73.4 118.6c-12.5-12.5-12.5-32.8 0-45.3s32.8-12.5 45.3 0l160 160z"></path></svg></div><div class="rac-icon rac-action-icon rac-action-angle-double-right-icon rac-toolbar__icon"><svg aria-hidden="true" focusable="false" data-prefix="fas" data-icon="angles-right" class="svg-inline--fa fa-angles-right " role="img" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512"><path fill="currentColor" d="M470.6 278.6c12.5-12.5 12.5-32.8 0-45.3l-160-160c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L402.7 256 265.4 393.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0l160-160zm-352 160l160-160c12.5-12.5 12.5-32.8 0-45.3l-160-160c-12.5-12.5-32.8-12.5-45.3 0s-12.5 32.8 0 45.3L210.7 256 73.4 393.4c-12.5 12.5-12.5 32.8 0 45.3s32.8 12.5 45.3 0z"></path></svg></div></div></div>

expand toggle: the expand icon is a toggle, the class doesnt change when clicked, only the associated svg

date formats: customer date of birth is mm-dd-yyyy and an example purchase history date is '12-26-2026 12:20 PM'
