#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

use calamine::{open_workbook, Data, Reader, Xlsx};
use chrono::{Duration as ChronoDuration, NaiveDate};
use serde::{Serialize, Deserialize};
use std::time::Duration;
use std::sync::{Arc, Mutex};
use std::path::Path;
use tauri::{AppHandle, Emitter, Manager, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::DialogExt;
use tauri::Listener;
use tokio::sync::oneshot;
// use tokio::sync::mpsc::channel;
use tokio::time::{timeout, sleep};


#[derive(Clone, Serialize)]
struct ProgressStatus {
    current: usize,
    total: usize,
    message: String,
}

#[derive(Clone, Serialize)]
struct MissingField {
    row_idx: u32,
    col_idx: u32,
    row_name: String,
    field_name: String,
}

#[derive(Deserialize)]
struct FieldUpdate {
    row_idx: u32,
    col_idx: u32,
    value: String,
}

#[tauri::command]
fn scan_empty_fields(file_path: String) -> Result<Vec<MissingField>, String> {
    let mut excel: Xlsx<_> = open_workbook(&file_path).map_err(|e| format!("Excel Error: {}", e))?;
    let sheet = excel.sheet_names().first().cloned().ok_or("No sheets found")?;
    let range = excel.worksheet_range(&sheet).map_err(|e| e.to_string())?;

    let mut missing = Vec::new();

    // Map the Calamine index (0-based) to the Umya index (1-based)
    let cols_to_check = vec![
        (0, 1, "Ext Package ID (Metrc)"),
        (3, 4, "Quantity"),
        (4, 5, "Lot/Batch ID"),
        (5, 6, "NDC"),
        (6, 7, "Packaging Date"),
        (7, 8, "Expiration Date"),

    ];

    for (i, row) in range.rows().enumerate().skip(1) {
        let row_name = row.get(2).map(|d| d.to_string()).unwrap_or_default(); // Column C
        let metrc = row.get(0).map(|d| d.to_string()).unwrap_or_default();
        
        if metrc.is_empty() && row_name.is_empty() { break; }

        for (cal_idx, umya_idx, col_name) in &cols_to_check {
            let val = row.get(*cal_idx).map(|d| d.to_string()).unwrap_or_default();
            if val.trim().is_empty() {
                missing.push(MissingField {
                    row_idx: (i + 1) as u32,
                    col_idx: *umya_idx,
                    row_name: row_name.clone(),
                    field_name: col_name.to_string(),
                });
            }
        }
    }
    Ok(missing)
}

#[tauri::command]
fn save_empty_fields(file_path: String, updates: Vec<FieldUpdate>) -> Result<(), String> {
    if updates.is_empty() { return Ok(()); }
    
    let path = Path::new(&file_path);
    let mut book = umya_spreadsheet::reader::xlsx::read(path).map_err(|e| format!("Failed to read Excel for writing: {}", e))?;
    
    let sheet = book.get_sheet_mut(&0).ok_or("Could not get first sheet")?;

    for update in updates {
        sheet.get_cell_mut((update.col_idx, update.row_idx)).set_value(update.value);
    }

    umya_spreadsheet::writer::xlsx::write(&book, path).map_err(|e| format!("Failed to save Excel file. Make sure it is closed. Error: {}", e))?;
    Ok(())
}

fn emit_progress(app: &AppHandle, current: usize, total: usize, message: &str) {
    let _ = app.emit(
        "import-progress",
        ProgressStatus {
            current,
            total,
            message: message.to_string(),
        },
    );
}

fn format_excel_date(data: &Data) -> String {
    let raw = data.to_string();
    if raw.trim().is_empty() {
        return String::new();
    }

    // 1. Handle Excel serial dates (e.g., 45220)
    if let Ok(serial) = raw.parse::<f64>() {
        if let Some(epoch) = NaiveDate::from_ymd_opt(1899, 12, 30) {
            let date = epoch + ChronoDuration::days(serial as i64);
            return date.format("%Y-%m-%d").to_string();
        }
    }

    // 2. Handle pre-formatted string dates from CSVs or text-formatted Excel columns
    if raw.contains('/') || raw.contains('-') {
        let formats = ["%m/%d/%Y", "%m-%d-%Y", "%m/%d/%y", "%Y-%m-%d"];
        for fmt in formats {
            if let Ok(parsed_date) = NaiveDate::parse_from_str(raw.trim(), fmt) {
                return parsed_date.format("%Y-%m-%d").to_string();
            }
        }
    }

    // Fallback if it matches no known format
    raw
}

#[tauri::command]
async fn start_import(app: AppHandle, file_path: String, is_bh: bool) -> Result<(), String> {
    let sweed_window = app
        .get_webview_window("sweed")
        .ok_or("Linked Sweed window not found. Please restart the app.")?;

    sweed_window.set_focus().map_err(|e| e.to_string())?;
    emit_progress(&app, 0, 0, "Reading Excel File...");

    let mut excel: Xlsx<_> =
        open_workbook(&file_path).map_err(|e| format!("Excel Error: {}", e))?;
    let sheet = excel
        .sheet_names()
        .first()
        .cloned()
        .ok_or("No sheets found")?;
    let range = excel.worksheet_range(&sheet).map_err(|e| e.to_string())?;
    let total_rows = range.get_size().0.saturating_sub(1);

    for (i, row) in range.rows().skip(1).enumerate() {

        if !sweed_window.is_focused().unwrap_or(true) {
            
            let (tx, rx) = oneshot::channel();

            app.dialog()
                .message("Automation paused because the window lost focus.\n\nPlease ensure the Receive Inventory window is active, then click OK to resume.")
                .title("Budpack Paused")
                .kind(tauri_plugin_dialog::MessageDialogKind::Warning)
                .show(move |_| {
                    // This closure fires ONLY when the user clicks 'OK'
                    let _ = tx.send(()); 
                });

            let _ = rx.await;

            sleep(Duration::from_millis(500)).await;
        }

        let current_row = i + 1;

        let metrc = row.get(0).map(|d| d.to_string()).unwrap_or_default();
        if metrc.is_empty() {
            break;
        }

        // let qty = row.get(3).map(|d| d.to_string()).unwrap_or_default();
        let ndc = row.get(5).map(|d| d.to_string()).unwrap_or_default();
        let lot = row.get(4).map(|d| d.to_string()).unwrap_or_default();
        let exp_date = format_excel_date(row.get(7).unwrap_or(&Data::Empty));
        let pack_date = format_excel_date(row.get(6).unwrap_or(&Data::Empty));
        let package_id_val = if is_bh { &lot } else { &ndc };

        emit_progress(
            &app,
            current_row,
            total_rows,
            &format!("Processing Row {}...", current_row),
        );


        // need to find table row with a column that has title containing metrc# then get to elements that are also part of that row
            let js_payload = format!(
            r#"
            (async function() {{
                const delay = ms => new Promise(r => setTimeout(r, ms));
                
                // 1. Locate the specific cell matching the current METRC loop value
                const metrcCell = document.querySelector('td[title="{metrc}"]');
                
                if (!metrcCell) {{
                    console.warn("Row for METRC {metrc} not found on this page.");
                    window.__TAURI__.event.emit("row_complete");
                    return;
                }}
                
                // 2. Traverse up to the parent table row (tr)
                const targetRow = metrcCell.closest("tr");
                
                if (!targetRow) {{
                    window.__TAURI__.event.emit("row_complete");
                    return;
                }}
                
                // 3. Scoped inject function targeting ONLY elements inside targetRow
                const injectField = async (row, selector, val) => {{
                    if (!val || val === "") return;
                    const el = row.querySelector(selector);
                    if (!el) return;
                    
                    const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value").set;
                    
                    el.focus();
                    if (el.value && el.value !== val) {{
                        nativeInputValueSetter.call(el, "");
                        el.dispatchEvent(new Event("input", {{ bubbles: true }}));
                        el.dispatchEvent(new Event("change", {{ bubbles: true }}));
                        await delay(50);
                    }};

                    nativeInputValueSetter.call(el, val);
                    el.dispatchEvent(new Event("input", {{ bubbles: true }}));
                    el.dispatchEvent(new Event("change", {{ bubbles: true }}));
                    el.dispatchEvent(new Event("blur", {{ bubbles: true }})); 
                }};

                // 4. Inject barcode, track code, and expiration explicitly inside this row
                await injectField(targetRow, "input[name='externalBarcode']", "{package_id_val}");
                await injectField(targetRow, "input[name='internalTrackCode']", "{ndc}"); 
                await injectField(targetRow, "input[name='expirationDate']", "{exp_date}");
                await injectField(targetRow, "input[name='distributorManufactureDate']", "{pack_date}");

                await delay(200);
                window.__TAURI__.event.emit("row_complete");
            }})();
            "#
        );

        let (tx, rx) = oneshot::channel();
        let tx_mutex = Arc::new(Mutex::new(Some(tx)));

        let event_id = app.listen_any("row_complete", move |_| {
            if let Some(sender) = tx_mutex.lock().unwrap().take() {
                let _ = sender.send(());
            }
        });

        sweed_window.eval(&js_payload).map_err(|e| e.to_string())?;

        let _ = timeout(Duration::from_secs(10), rx).await;

        app.unlisten(event_id);

        sleep(Duration::from_millis(100)).await;
    }

    emit_progress(&app, total_rows, total_rows, "Import Complete!");
    Ok(())
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ColumnAliases {
    date: Vec<String>,
    transaction: Vec<String>,
    store: Vec<String>,
    product: Vec<String>,
    qty: Vec<String>,
    taxes: Vec<String>,
    subtotal_discount: Vec<String>,
    grand_total_discount: Vec<String>,
    promo_discount: Vec<String>,
    total_due: Vec<String>,
}

#[derive(Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
struct HistorySelectorsConfig {
    purchase_history_url_substring: String,
    info_tab_url_substring: String,
    info_tab_button: String,
    purchase_history_tab_button: String,
    first_name_input: String,
    last_name_input: String,
    dob_input: String,
    data_table: String,
    header_row: String,
    header_cell: String,
    body_rows: String,
    body_cell: String,
    header_expand_action: String,
    expand_icon_expanded_class: String,
    expand_icon_svg: String,
    expand_icon_expanded_name: String,
    pagination_toolbar: String,
    pagination_pages_text: String,
    next_page_button: String,
    disabled_icon_class: String,
    column_aliases: ColumnAliases,
    expand_wait_ms: u64,
    tab_switch_wait_ms: u64,
    pagination_wait_ms: u64,
    command_timeout_ms: u64,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PatientDemographicsPayload {
    first_name: String,
    last_name: String,
    date_of_birth: String,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct RawScrapedRowPayload {
    date: String,
    transaction: String,
    store: String,
    product: String,
    qty: String,
    taxes: String,
    subtotal_discount: String,
    grand_total_discount: String,
    promo_discount: String,
    total_due: String,
}

#[derive(Clone, Serialize)]
#[serde(rename_all = "camelCase")]
struct RawHistoryPayload {
    patient: PatientDemographicsPayload,
    rows: Vec<RawScrapedRowPayload>,
    pages_scraped: usize,
    reached_end_early: bool,
    warnings: Vec<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct PageScrapeResult {
    ok: bool,
    error: Option<String>,
    rows: Option<Vec<RawScrapedRowPayload>>,
    pages_text: Option<String>,
    has_next_page: Option<bool>,
    reached_end_early: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct SimpleEvalResult {
    ok: bool,
    error: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct DemographicsEvalResult {
    ok: bool,
    error: Option<String>,
    first_name: Option<String>,
    last_name: Option<String>,
    date_of_birth: Option<String>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct ExpandEvalResult {
    ok: bool,
    error: Option<String>,
    clicked: Option<bool>,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct TabSwitchEvalResult {
    ok: bool,
    error: Option<String>,
    #[allow(dead_code)]
    url: Option<String>,
}

#[tauri::command]
fn get_sweed_url(app: AppHandle) -> Result<String, String> {
    let sweed_window = app
        .get_webview_window("sweed")
        .ok_or("No connected browser window found. Please restart the app.")?;
    let url = sweed_window
        .url()
        .map_err(|e| format!("Failed to read active browser URL: {}", e))?;
    Ok(url.to_string())
}

#[tauri::command]
fn save_pdf_bytes(file_path: String, data: Vec<u8>) -> Result<(), String> {
    std::fs::write(&file_path, &data)
        .map_err(|e| format!("Failed to save PDF file: {}", e))
}

async fn eval_json_in_sweed<T: serde::de::DeserializeOwned>(
    app: &AppHandle,
    sweed_window: &tauri::WebviewWindow,
    event_name: &str,
    js_body: String,
    timeout_ms: u64,
) -> Result<T, String> {
    let (tx, rx) = oneshot::channel::<String>();
    let tx_mutex = Arc::new(Mutex::new(Some(tx)));

    let event_id = app.listen_any(event_name, move |event| {
        if let Some(sender) = tx_mutex.lock().unwrap().take() {
            let _ = sender.send(event.payload().to_string());
        }
    });

    if let Err(e) = sweed_window.eval(&js_body) {
        app.unlisten(event_id);
        return Err(format!("Failed to execute script in connected browser window: {}", e));
    }

    let raw_payload = match timeout(Duration::from_millis(timeout_ms), rx).await {
        Ok(Ok(payload)) => payload,
        Ok(Err(_)) => {
            app.unlisten(event_id);
            return Err("Browser communication channel closed unexpectedly.".to_string());
        }
        Err(_) => {
            app.unlisten(event_id);
            return Err(format!(
                "Timed out waiting for response from the connected browser window during step \"{}\".",
                event_name
            ));
        }
    };

    app.unlisten(event_id);

    serde_json::from_str::<T>(&raw_payload)
        .map_err(|e| format!("Failed to parse browser response payload: {}", e))
}

fn ensure_url_contains(
    sweed_window: &tauri::WebviewWindow,
    required_substring: &str,
) -> Result<String, String> {
    let current = sweed_window
        .url()
        .map_err(|_| "Browser window disconnected.".to_string())?
        .to_string();
    if !current.contains(required_substring) {
        return Err(format!(
            "Extraction halted: expected URL containing \"{}\", but active URL is \"{}\".",
            required_substring, current
        ));
    }
    Ok(current)
}

#[allow(clippy::too_many_arguments)]
async fn switch_tab_and_wait(
    app: &AppHandle,
    sweed_window: &tauri::WebviewWindow,
    event_name: &str,
    button_selector: &str,
    target_url_substring: &str,
    ready_selectors: &[&str],
    settle_wait_ms: u64,
    timeout_ms: u64,
    tab_label: &str,
) -> Result<(), String> {
    let js_body = String::from(
        r#"
        (async function(__eventName, __btnSel, __targetSub, __readySels, __settleMs, __tabLabel) {
            const emit = (payload) => window.__TAURI__.event.emit(__eventName, payload);
            const delay = (ms) => new Promise((r) => setTimeout(r, ms));
            try {
                const btn = document.querySelector(__btnSel);
                if (!btn) {
                    emit({
                        ok: false,
                        error: __tabLabel + " button not found (selector changed).",
                        url: window.location.href
                    });
                    return;
                }

                const dispatchPointerMouseClick = (el) => {
                    if (typeof el.scrollIntoView === "function") {
                        el.scrollIntoView({ block: "center", inline: "center" });
                    }
                    const rect = el.getBoundingClientRect();
                    const cx = rect.left + rect.width / 2;
                    const cy = rect.top + rect.height / 2;
                    const topEl = document.elementFromPoint(cx, cy);
                    const target = (topEl && el.contains(topEl)) ? topEl : el;
                    const base = {
                        bubbles: true,
                        cancelable: true,
                        composed: true,
                        view: window,
                        clientX: cx,
                        clientY: cy,
                        button: 0
                    };
                    const hasPointer = typeof PointerEvent === "function";

                    if (hasPointer) {
                        target.dispatchEvent(new PointerEvent("pointerover", { ...base, buttons: 0, pointerType: "mouse", isPrimary: true }));
                    }
                    target.dispatchEvent(new MouseEvent("mouseover", { ...base, buttons: 0 }));
                    if (hasPointer) {
                        target.dispatchEvent(new PointerEvent("pointerenter", { ...base, bubbles: false, buttons: 0, pointerType: "mouse", isPrimary: true }));
                    }
                    target.dispatchEvent(new MouseEvent("mouseenter", { ...base, bubbles: false, buttons: 0 }));
                    if (hasPointer) {
                        target.dispatchEvent(new PointerEvent("pointerdown", { ...base, buttons: 1, pointerType: "mouse", isPrimary: true }));
                    }
                    target.dispatchEvent(new MouseEvent("mousedown", { ...base, buttons: 1, detail: 1 }));
                    if (typeof el.focus === "function") {
                        el.focus({ preventScroll: true });
                    }
                    if (hasPointer) {
                        target.dispatchEvent(new PointerEvent("pointerup", { ...base, buttons: 0, pointerType: "mouse", isPrimary: true }));
                    }
                    target.dispatchEvent(new MouseEvent("mouseup", { ...base, buttons: 0, detail: 1 }));
                    target.dispatchEvent(new MouseEvent("click", { ...base, buttons: 0, detail: 1 }));
                };

                const dispatchKeyFallback = (el) => {
                    if (typeof el.focus === "function") {
                        el.focus({ preventScroll: true });
                    }
                    for (const key of ["Enter", " "]) {
                        const code = key === " " ? "Space" : "Enter";
                        el.dispatchEvent(new KeyboardEvent("keydown", { key, code, bubbles: true, cancelable: true, composed: true }));
                        el.dispatchEvent(new KeyboardEvent("keyup", { key, code, bubbles: true, cancelable: true, composed: true }));
                    }
                };

                const waitForUrl = async (maxMs) => {
                    const start = Date.now();
                    while (Date.now() - start < maxMs) {
                        if (window.location.href.includes(__targetSub)) return true;
                        await delay(150);
                    }
                    return window.location.href.includes(__targetSub);
                };

                dispatchPointerMouseClick(btn);
                let switched = await waitForUrl(1000);

                if (!switched) {
                    dispatchKeyFallback(btn);
                    switched = await waitForUrl(3000);
                }

                if (!switched) {
                    emit({
                        ok: false,
                        error: 'Extraction halted: expected URL containing "' + __targetSub + '", but active URL is "' + window.location.href + '" after clicking ' + __tabLabel + ' (pointer/mouse sequence and keyboard fallback did not switch tabs).',
                        url: window.location.href
                    });
                    return;
                }

                await delay(__settleMs);

                const readyStart = Date.now();
                while (Date.now() - readyStart < 2500) {
                    if (__readySels.every((sel) => !!document.querySelector(sel))) {
                        break;
                    }
                    await delay(150);
                }

                if (!window.location.href.includes(__targetSub)) {
                    emit({
                        ok: false,
                        error: 'Extraction halted: expected URL containing "' + __targetSub + '", but active URL is "' + window.location.href + '".',
                        url: window.location.href
                    });
                    return;
                }

                emit({ ok: true, url: window.location.href });
            } catch (err) {
                emit({
                    ok: false,
                    error: "Failed while switching to " + __tabLabel + ": " + String(err),
                    url: window.location.href
                });
            }
        })"#
    ) + &format!(
        "({ev}, {btn}, {sub}, {ready}, {settle}, {label});",
        ev = serde_json::to_string(event_name).unwrap(),
        btn = serde_json::to_string(button_selector).unwrap(),
        sub = serde_json::to_string(target_url_substring).unwrap(),
        ready = serde_json::to_string(ready_selectors).unwrap(),
        settle = settle_wait_ms,
        label = serde_json::to_string(tab_label).unwrap(),
    );

    let res: TabSwitchEvalResult = eval_json_in_sweed(
        app,
        sweed_window,
        event_name,
        js_body,
        timeout_ms,
    )
    .await?;

    if !res.ok {
        return Err(
            res.error
                .unwrap_or_else(|| format!("Failed to switch to {}.", tab_label)),
        );
    }

    Ok(())
}

#[tauri::command]
async fn extract_patient_history(
    app: AppHandle,
    start_date: String,
    end_date: String,
    expand_complete: bool,
    selectors: HistorySelectorsConfig,
) -> Result<RawHistoryPayload, String> {
    let _ = end_date; // End date filtering is applied strictly in TypeScript parser
    let sweed_window = app
        .get_webview_window("sweed")
        .ok_or("No connected browser window found. Please restart the app.")?;

    // Strict gatekeeping before beginning extraction
    ensure_url_contains(&sweed_window, &selectors.purchase_history_url_substring)?;

    let mut warnings: Vec<String> = Vec::new();

    // 1. Switch to Info tab using full pointer/mouse click sequence (+ keyboard fallback) and wait for inputs
    switch_tab_and_wait(
        &app,
        &sweed_window,
        "history_step_info",
        &selectors.info_tab_button,
        &selectors.info_tab_url_substring,
        &[
            &selectors.first_name_input,
            &selectors.last_name_input,
            &selectors.dob_input,
        ],
        selectors.tab_switch_wait_ms,
        selectors.command_timeout_ms,
        "Patient Info tab",
    )
    .await?;

    let read_demo_js = format!(
        r#"
        (function() {{
            const firstEl = document.querySelector({first_sel});
            const lastEl = document.querySelector({last_sel});
            const dobEl = document.querySelector({dob_sel});
            if (!firstEl || !lastEl || !dobEl) {{
                window.__TAURI__.event.emit("history_demographics", {{
                    ok: false,
                    error: "One or more patient demographic inputs (first name, last name, DOB) were not found on the Info tab."
                }});
                return;
            }}
            window.__TAURI__.event.emit("history_demographics", {{
                ok: true,
                firstName: (firstEl.value || "").trim(),
                lastName: (lastEl.value || "").trim(),
                dateOfBirth: (dobEl.value || "").trim()
            }});
        }})();
        "#,
        first_sel = serde_json::to_string(&selectors.first_name_input).unwrap(),
        last_sel = serde_json::to_string(&selectors.last_name_input).unwrap(),
        dob_sel = serde_json::to_string(&selectors.dob_input).unwrap(),
    );

    let demo_res: DemographicsEvalResult = eval_json_in_sweed(
        &app,
        &sweed_window,
        "history_demographics",
        read_demo_js,
        selectors.command_timeout_ms,
    )
    .await?;
    if !demo_res.ok {
        return Err(demo_res.error.unwrap_or_else(|| "Failed to read patient demographics.".to_string()));
    }

    // Return to Purchase History tab using full pointer/mouse click sequence (+ keyboard fallback)
    switch_tab_and_wait(
        &app,
        &sweed_window,
        "history_step_back",
        &selectors.purchase_history_tab_button,
        &selectors.purchase_history_url_substring,
        &[&selectors.data_table],
        selectors.tab_switch_wait_ms,
        selectors.command_timeout_ms,
        "Purchase History tab",
    )
    .await?;

    // 2. Scrape paginated table rows in reverse chronological order
    let aliases_json = serde_json::json!({
        "date": selectors.column_aliases.date,
        "transaction": selectors.column_aliases.transaction,
        "store": selectors.column_aliases.store,
        "product": selectors.column_aliases.product,
        "qty": selectors.column_aliases.qty,
        "taxes": selectors.column_aliases.taxes,
        "subtotalDiscount": selectors.column_aliases.subtotal_discount,
        "grandTotalDiscount": selectors.column_aliases.grand_total_discount,
        "promoDiscount": selectors.column_aliases.promo_discount,
        "totalDue": selectors.column_aliases.total_due,
    });

    let mut all_rows: Vec<RawScrapedRowPayload> = Vec::new();
    let mut pages_scraped: usize = 0;
    let mut reached_end_early = false;
    let mut prev_pages_text = String::new();
    let max_pages = 50usize;

    loop {
        ensure_url_contains(&sweed_window, &selectors.purchase_history_url_substring)?;

        // If Complete History mode is requested, expand the header toggle if currently collapsed
        // (guards against both initial collapsed state and grids that reset expansion on pagination)
        if expand_complete {

            let expand_js = format!(
                r#"
                (function() {{
                    const table = document.querySelector({table_sel});
                    if (!table) {{
                        window.__TAURI__.event.emit("history_expand", {{ ok: false, error: "Purchase History data table not found inside <form>." }});
                        return;
                    }}
                    const expandBtn = table.querySelector({expand_sel});
                    if (!expandBtn) {{
                        window.__TAURI__.event.emit("history_expand", {{ ok: false, error: "Header expand toggle (rac-grid__expand-action) not found." }});
                        return;
                    }}
                    const svg = expandBtn.querySelector({svg_sel});
                    const iconName = svg ? (svg.getAttribute("data-icon") || "") : "";
                    const alreadyExpanded =
                        expandBtn.classList.contains({expanded_class}) ||
                        iconName === {expanded_name};
                    if (!alreadyExpanded) {{
                        expandBtn.click();
                        window.__TAURI__.event.emit("history_expand", {{ ok: true, clicked: true }});
                        return;
                    }}
                    window.__TAURI__.event.emit("history_expand", {{ ok: true, clicked: false }});
                }})();
                "#,
                table_sel = serde_json::to_string(&selectors.data_table).unwrap(),
                expand_sel = serde_json::to_string(&selectors.header_expand_action).unwrap(),
                svg_sel = serde_json::to_string(&selectors.expand_icon_svg).unwrap(),
                expanded_class = serde_json::to_string(&selectors.expand_icon_expanded_class).unwrap(),
                expanded_name = serde_json::to_string(&selectors.expand_icon_expanded_name).unwrap(),
            );
            let expand_res: ExpandEvalResult = eval_json_in_sweed(
                &app,
                &sweed_window,
                "history_expand",
                expand_js,
                selectors.command_timeout_ms,
            )
            .await?;
            if !expand_res.ok {
                return Err(expand_res.error.unwrap_or_else(|| "Failed to expand complete history rows.".to_string()));
            }
            if expand_res.clicked.unwrap_or(false) {
                sleep(Duration::from_millis(selectors.expand_wait_ms)).await;
            }
        }

        let scrape_js = format!(
            r#"
            (function() {{
                const table = document.querySelector({table_sel});
                if (!table) {{
                    window.__TAURI__.event.emit("history_page", {{ ok: false, error: "Purchase History data table not found inside <form>." }});
                    return;
                }}
                const headerRow = table.querySelector({header_row_sel});
                if (!headerRow) {{
                    window.__TAURI__.event.emit("history_page", {{ ok: false, error: "Table header row not found." }});
                    return;
                }}
                const normalize = (s) => (s || "").replace(/\s+/g, " ").trim().toLowerCase();
                const headers = Array.from(headerRow.querySelectorAll({header_cell_sel})).map((th) => normalize(th.innerText || th.textContent));
                const aliases = {aliases};
                const findIdx = (list) => {{
                    for (let i = 0; i < headers.length; i++) {{
                        for (const candidate of list) {{
                            if (headers[i] === candidate || headers[i].includes(candidate)) return i;
                        }}
                    }}
                    return -1;
                }};

                const idx = {{
                    date: findIdx(aliases.date),
                    transaction: findIdx(aliases.transaction),
                    store: findIdx(aliases.store),
                    product: findIdx(aliases.product),
                    qty: findIdx(aliases.qty),
                    taxes: findIdx(aliases.taxes),
                    subtotalDiscount: findIdx(aliases.subtotalDiscount),
                    grandTotalDiscount: findIdx(aliases.grandTotalDiscount),
                    promoDiscount: findIdx(aliases.promoDiscount),
                    totalDue: findIdx(aliases.totalDue),
                }};

                const requiredKeys = ["date", "transaction", "store", "qty", "taxes", "subtotalDiscount", "grandTotalDiscount", "promoDiscount", "totalDue"];
                const missing = requiredKeys.filter((k) => idx[k] < 0);
                if (missing.length > 0) {{
                    window.__TAURI__.event.emit("history_page", {{
                        ok: false,
                        error: "Missing expected table column(s): " + missing.join(", ")
                    }});
                    return;
                }}

                const cellText = (cells, i) => {{
                    if (i < 0 || i >= cells.length) return "";
                    const td = cells[i];
                    return (td.innerText || td.textContent || "").replace(/\s+/g, " ").trim();
                }};

                const parseToIso = (raw) => {{
                    const m = (raw || "").trim().match(/^(\d{{1,2}})[-/](\d{{1,2}})[-/](\d{{4}})\b/);
                    if (!m) return null;
                    return m[3] + "-" + m[1].padStart(2, "0") + "-" + m[2].padStart(2, "0");
                }};

                const startIso = {start_iso};
                const trs = Array.from(table.querySelectorAll({body_rows_sel}));
                const rows = [];
                let reachedOlder = false;
                let collectingOlderChildren = false;

                for (const tr of trs) {{
                    const cells = Array.from(tr.querySelectorAll({body_cell_sel}));
                    if (cells.length === 0) continue;

                    const date = cellText(cells, idx.date);
                    const transaction = cellText(cells, idx.transaction);
                    const store = cellText(cells, idx.store);
                    const isParent = date !== "" || transaction !== "" || store !== "";

                    if (isParent) {{
                        const iso = parseToIso(date);
                        if (iso && iso < startIso) {{
                            reachedOlder = true;
                            collectingOlderChildren = true;
                            break;
                        }}
                        collectingOlderChildren = false;
                    }} else if (collectingOlderChildren) {{
                        continue;
                    }}

                    rows.push({{
                        date,
                        transaction,
                        store,
                        product: cellText(cells, idx.product),
                        qty: cellText(cells, idx.qty),
                        taxes: cellText(cells, idx.taxes),
                        subtotalDiscount: cellText(cells, idx.subtotalDiscount),
                        grandTotalDiscount: cellText(cells, idx.grandTotalDiscount),
                        promoDiscount: cellText(cells, idx.promoDiscount),
                        totalDue: cellText(cells, idx.totalDue),
                    }});
                }}

                const toolbar = document.querySelector({toolbar_sel});
                const pagesEl = toolbar ? toolbar.querySelector({pages_sel}) : null;
                const pagesText = pagesEl ? (pagesEl.textContent || "").trim() : "";
                const nextBtn = document.querySelector({next_sel});
                const hasNextPage = !!(nextBtn && !nextBtn.classList.contains({disabled_class}));

                window.__TAURI__.event.emit("history_page", {{
                    ok: true,
                    rows,
                    pagesText,
                    hasNextPage,
                    reachedEndEarly: reachedOlder
                }});
            }})();
            "#,
            table_sel = serde_json::to_string(&selectors.data_table).unwrap(),
            header_row_sel = serde_json::to_string(&selectors.header_row).unwrap(),
            header_cell_sel = serde_json::to_string(&selectors.header_cell).unwrap(),
            aliases = aliases_json.to_string(),
            start_iso = serde_json::to_string(&start_date).unwrap(),
            body_rows_sel = serde_json::to_string(&selectors.body_rows).unwrap(),
            body_cell_sel = serde_json::to_string(&selectors.body_cell).unwrap(),
            toolbar_sel = serde_json::to_string(&selectors.pagination_toolbar).unwrap(),
            pages_sel = serde_json::to_string(&selectors.pagination_pages_text).unwrap(),
            next_sel = serde_json::to_string(&selectors.next_page_button).unwrap(),
            disabled_class = serde_json::to_string(&selectors.disabled_icon_class).unwrap(),
        );

        let page_res: PageScrapeResult = eval_json_in_sweed(
            &app,
            &sweed_window,
            "history_page",
            scrape_js,
            selectors.command_timeout_ms,
        )
        .await?;

        if !page_res.ok {
            return Err(page_res.error.unwrap_or_else(|| "Failed to read purchase history table.".to_string()));
        }

        let current_pages_text = page_res.pages_text.unwrap_or_default();
        if pages_scraped > 0 && !current_pages_text.is_empty() && current_pages_text == prev_pages_text {
            warnings.push("Pagination did not advance after clicking Next; stopped reading additional pages.".to_string());
            break;
        }
        prev_pages_text = current_pages_text;

        if let Some(rows) = page_res.rows {
            all_rows.extend(rows);
        }
        pages_scraped += 1;

        if page_res.reached_end_early.unwrap_or(false) {
            reached_end_early = true;
            break;
        }

        if !page_res.has_next_page.unwrap_or(false) || pages_scraped >= max_pages {
            break;
        }

        // Click next page button and wait for table update
        let click_next_js = format!(
            r#"
            (function() {{
                const nextBtn = document.querySelector({next_sel});
                if (!nextBtn || nextBtn.classList.contains({disabled_class})) {{
                    window.__TAURI__.event.emit("history_next", {{ ok: false, error: "Next page button unavailable." }});
                    return;
                }}
                nextBtn.click();
                window.__TAURI__.event.emit("history_next", {{ ok: true }});
            }})();
            "#,
            next_sel = serde_json::to_string(&selectors.next_page_button).unwrap(),
            disabled_class = serde_json::to_string(&selectors.disabled_icon_class).unwrap(),
        );
        let next_res: SimpleEvalResult = eval_json_in_sweed(
            &app,
            &sweed_window,
            "history_next",
            click_next_js,
            selectors.command_timeout_ms,
        )
        .await?;
        if !next_res.ok {
            break;
        }

        sleep(Duration::from_millis(selectors.pagination_wait_ms)).await;
    }

    Ok(RawHistoryPayload {
        patient: PatientDemographicsPayload {
            first_name: demo_res.first_name.unwrap_or_default(),
            last_name: demo_res.last_name.unwrap_or_default(),
            date_of_birth: demo_res.date_of_birth.unwrap_or_default(),
        },
        rows: all_rows,
        pages_scraped,
        reached_end_early,
        warnings,
    })
}

fn main() {
    tauri::Builder::default()
        .plugin(tauri_plugin_store::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_dialog::init())
        .on_window_event(|_window, event| {
            if let tauri::WindowEvent::Destroyed = event {
                if _window.label() == "main" {
                    let app = _window.app_handle();
                    if let Some(sweed) = app.get_webview_window("sweed") {
                        let _ = sweed.destroy();
                    }
                }
            }
        })
        .setup(|app| {
            WebviewWindowBuilder::new(
                app,
                "sweed",
                WebviewUrl::External(
                    "https://store.sweedpos.com/inventory/purchases" // change demo to store for live version
                        .parse()
                        .unwrap(),
                ),
            )
            .title("Budpack - Receive Inventory")
            .inner_size(1100.0, 850.0)
            .maximized(true)
            .build()?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            start_import,
            scan_empty_fields,
            save_empty_fields,
            get_sweed_url,
            save_pdf_bytes,
            extract_patient_history
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
