import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatCents, formatQuantity } from './money';
import { formatIsoDateDisplay } from './parser';
import { DISPENSARY_HEADER_NAME } from './selectors';
import type { HistoryReportData } from './types';

interface JsPdfWithAutoTable extends jsPDF {
    lastAutoTable?: { finalY: number };
}

/**
 * Generates a print-ready PDF byte buffer for a Patient History Report.
 * Handled entirely in memory — no temporary HTML/PII files are written to disk.
 */
export function generatePatientHistoryPdf(report: HistoryReportData): Uint8Array {
    const isComplete = report.mode === 'complete';
    const doc = new jsPDF({
        orientation: isComplete ? 'landscape' : 'portrait',
        unit: 'pt',
        format: 'letter',
    }) as JsPdfWithAutoTable;

    const pageWidth = doc.internal.pageSize.getWidth();
    const pageHeight = doc.internal.pageSize.getHeight();
    const marginX = 36;

    // Header band
    doc.setFillColor(24, 34, 48);
    doc.rect(0, 0, pageWidth, 74, 'F');

    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(17);
    doc.text(DISPENSARY_HEADER_NAME, marginX, 32);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    const modeLabel = isComplete
        ? 'Complete Dispensing History Report'
        : 'De-identified Purchase History Report';
    doc.text(modeLabel, marginX, 52);

    doc.setFontSize(9);
    doc.setTextColor(200, 212, 228);
    doc.text(`Generated: ${report.generatedAt}`, pageWidth - marginX, 32, {
        align: 'right',
    });
    doc.text(
        `Range: ${formatIsoDateDisplay(report.startDate)} – ${formatIsoDateDisplay(report.endDate)}`,
        pageWidth - marginX,
        52,
        { align: 'right' }
    );

    // Patient metadata block
    const metaTop = 94;
    doc.setFillColor(245, 247, 250);
    doc.setDrawColor(218, 224, 232);
    doc.roundedRect(marginX, metaTop, pageWidth - marginX * 2, 46, 4, 4, 'FD');

    doc.setTextColor(70, 80, 95);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.text('PATIENT NAME', marginX + 14, metaTop + 17);
    doc.text('DATE OF BIRTH', marginX + 240, metaTop + 17);
    doc.text('TRANSACTIONS', pageWidth - marginX - 180, metaTop + 17);
    doc.text(
        isComplete ? 'LINE ITEMS' : 'TOTAL QTY',
        pageWidth - marginX - 88,
        metaTop + 17
    );

    doc.setTextColor(20, 28, 38);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    doc.text(report.patient.fullName, marginX + 14, metaTop + 34);
    doc.text(report.patient.dateOfBirth, marginX + 240, metaTop + 34);
    doc.text(String(report.totals.transactionCount), pageWidth - marginX - 180, metaTop + 34);
    doc.text(
        isComplete
            ? String(report.totals.lineItemCount)
            : formatQuantity(report.totals.totalQtyThousandths),
        pageWidth - marginX - 88,
        metaTop + 34
    );

    // Table columns & rows
    const head = isComplete
        ? [[
            'Date',
            'Transaction #',
            'Store',
            'Product Name',
            'QTY',
            'Taxes',
            'Combined Discounts',
            'Total Due',
        ]]
        : [[
            'Date',
            'Transaction #',
            'Store',
            'QTY',
            'Taxes',
            'Combined Discounts',
            'Total Due',
        ]];

    const body = report.displayRows.map((row) => {
        const displayDate = row.date.split(' ')[0] || row.date;
        if (isComplete) {
            return [
                displayDate,
                row.transaction,
                row.store,
                row.product,
                formatQuantity(row.qtyThousandths),
                formatCents(row.taxesCents),
                formatCents(row.combinedDiscountCents),
                formatCents(row.totalDueCents),
            ];
        }
        return [
            displayDate,
            row.transaction,
            row.store,
            formatQuantity(row.qtyThousandths),
            formatCents(row.taxesCents),
            formatCents(row.combinedDiscountCents),
            formatCents(row.totalDueCents),
        ];
    });

    autoTable(doc, {
        startY: metaTop + 62,
        head,
        body,
        theme: 'striped',
        showHead: 'everyPage',
        margin: { left: marginX, right: marginX, bottom: 48 },
        styles: {
            font: 'helvetica',
            fontSize: isComplete ? 8 : 8.5,
            cellPadding: 5,
            textColor: [30, 36, 44],
            lineColor: [222, 226, 232],
            lineWidth: 0.4,
            overflow: 'linebreak',
        },
        headStyles: {
            fillColor: [57, 108, 216],
            textColor: [255, 255, 255],
            fontStyle: 'bold',
            halign: 'left',
        },
        alternateRowStyles: {
            fillColor: [248, 250, 252],
        },
        columnStyles: isComplete
            ? {
                0: { cellWidth: 62 },
                1: { cellWidth: 74 },
                2: { cellWidth: 112 },
                3: { cellWidth: 'auto' },
                4: { cellWidth: 40, halign: 'right' },
                5: { cellWidth: 58, halign: 'right' },
                6: { cellWidth: 82, halign: 'right' },
                7: { cellWidth: 64, halign: 'right' },
            }
            : {
                0: { cellWidth: 70 },
                1: { cellWidth: 78 },
                2: { cellWidth: 'auto' },
                3: { cellWidth: 42, halign: 'right' },
                4: { cellWidth: 60, halign: 'right' },
                5: { cellWidth: 86, halign: 'right' },
                6: { cellWidth: 66, halign: 'right' },
            },
        didDrawPage: (data) => {
            const pageNum = doc.getNumberOfPages();
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(8);
            doc.setTextColor(120, 130, 145);
            doc.text(
                `${DISPENSARY_HEADER_NAME} • Confidential Patient Dispensing Record`,
                marginX,
                pageHeight - 22
            );
            doc.text(`Page ${data.pageNumber} of ${pageNum}`, pageWidth - marginX, pageHeight - 22, {
                align: 'right',
            });
        },
    });

    // Totals summary box (strictly derived from parent summary rows)
    let afterTableY = (doc.lastAutoTable?.finalY ?? metaTop + 100) + 18;
    const boxHeight = 90;
    const boxWidth = 280;
    const boxX = pageWidth - marginX - boxWidth;

    if (afterTableY + boxHeight > pageHeight - 44) {
        doc.addPage();
        afterTableY = 48;
    }

    doc.setFillColor(245, 247, 250);
    doc.setDrawColor(57, 108, 216);
    doc.setLineWidth(1);
    doc.roundedRect(boxX, afterTableY, boxWidth, boxHeight, 4, 4, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(24, 34, 48);
    doc.text('SUMMARY TOTALS (Transaction Summary Rows)', boxX + 12, afterTableY + 18);

    const drawTotalRow = (label: string, value: string, y: number, bold = false) => {
        doc.setFont('helvetica', bold ? 'bold' : 'normal');
        doc.setFontSize(bold ? 10.5 : 9.5);
        doc.setTextColor(bold ? 24 : 60, bold ? 34 : 70, bold ? 48 : 85);
        doc.text(label, boxX + 12, y);
        doc.text(value, boxX + boxWidth - 12, y, { align: 'right' });
    };

    drawTotalRow('Total Quantity:', formatQuantity(report.totals.totalQtyThousandths), afterTableY + 36);
    drawTotalRow('Total Tax Paid:', formatCents(report.totals.totalTaxCents), afterTableY + 51);
    drawTotalRow(
        'Total Combined Discounts:',
        formatCents(report.totals.totalCombinedDiscountCents),
        afterTableY + 66
    );
    drawTotalRow('Total Due:', formatCents(report.totals.totalDueCents), afterTableY + 82, true);

    // Optional warnings footer section (e.g., reconciliation divergence or non-numeric cells)
    if (report.warnings.length > 0) {
        let warnY = afterTableY + boxHeight + 18;
        if (warnY + 40 > pageHeight - 44) {
            doc.addPage();
            warnY = 48;
        }
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(8.5);
        doc.setTextColor(168, 80, 20);
        doc.text(`Data & Reconciliation Notes (${report.warnings.length}):`, marginX, warnY);
        warnY += 12;

        doc.setFont('helvetica', 'normal');
        doc.setFontSize(7.5);
        doc.setTextColor(95, 70, 50);
        const maxWidth = pageWidth - marginX * 2;
        for (const w of report.warnings.slice(0, 12)) {
            const lines = doc.splitTextToSize(`• ${w}`, maxWidth) as string[];
            if (warnY + lines.length * 10 > pageHeight - 40) {
                doc.addPage();
                warnY = 48;
            }
            doc.text(lines, marginX, warnY);
            warnY += lines.length * 10 + 2;
        }
        if (report.warnings.length > 12) {
            doc.text(
                `...and ${report.warnings.length - 12} additional note(s).`,
                marginX,
                warnY
            );
        }
    }

    // Re-stamp page X of Y cleanly across all pages
    const totalPages = doc.getNumberOfPages();
    for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFillColor(255, 255, 255);
        doc.rect(pageWidth - marginX - 90, pageHeight - 32, 95, 16, 'F');
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(120, 130, 145);
        doc.text(`Page ${i} of ${totalPages}`, pageWidth - marginX, pageHeight - 22, {
            align: 'right',
        });
    }

    const arrayBuffer = doc.output('arraybuffer');
    return new Uint8Array(arrayBuffer);
}

/**
 * Generates a sanitized default filename for the PDF Save As dialog.
 */
export function buildDefaultPdfFilename(report: HistoryReportData): string {
    const safeName = report.patient.fullName
        .replace(/[^a-zA-Z0-9]+/g, '_')
        .replace(/^_+|_+$/g, '') || 'Patient';
    const modeSlug = report.mode === 'complete' ? 'Complete' : 'DeIdentified';
    return `Patient_History_${safeName}_${report.startDate}_to_${report.endDate}_${modeSlug}.pdf`;
}
