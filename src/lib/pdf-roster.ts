import { formatKolkataDateTime } from "@/lib/date-utils";

export interface EntryRosterRow {
  participantCode: string;
  fullName: string;
  email: string;
  phone: string;
  college: string;
  academicLabel: string;
  eventsLabel: string;
  paymentLabel: string;
}

export interface EntryRosterPdfInput {
  title: string;
  filterSummary: string;
  generatedAtLabel?: string;
  rows: readonly EntryRosterRow[];
}

const PAGE_WIDTH = 842; // A4 landscape pt
const PAGE_HEIGHT = 595;
const MARGIN_X = 28;
const TABLE_WIDTH = PAGE_WIDTH - MARGIN_X * 2; // 786pt

interface RosterColumn {
  key: keyof EntryRosterRow | "index" | "gate";
  label: string;
  width: number;
  maxChars: number;
}

const COLUMNS: readonly RosterColumn[] = [
  { key: "index", label: "#", width: 28, maxChars: 4 },
  { key: "participantCode", label: "Student ID", width: 68, maxChars: 11 },
  { key: "fullName", label: "Student Name", width: 124, maxChars: 24 },
  { key: "phone", label: "Mobile", width: 70, maxChars: 12 },
  { key: "college", label: "College", width: 148, maxChars: 28 },
  { key: "academicLabel", label: "Course / Year", width: 92, maxChars: 18 },
  { key: "eventsLabel", label: "Events", width: 144, maxChars: 28 },
  { key: "paymentLabel", label: "Payment", width: 54, maxChars: 10 },
  { key: "gate", label: "Entry", width: 58, maxChars: 9 },
];

export function normalizePdfAscii(input: string): string {
  return String(input ?? "")
    .replace(/कृति/g, "kriti")
    .replace(/₹/g, "Rs.")
    .replace(/[—–]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/•|·/g, " - ")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/[^\x20-\x7E]/g, "?")
    .replace(/\s{2,}/g, " ")
    .trim();
}

function escapePdfString(text: string): string {
  return text.replace(/\\/g, "\\\\").replace(/\(/g, "\\(").replace(/\)/g, "\\)");
}

function wrapText(raw: string, maxChars: number, maxLines = 2): string[] {
  const clean = normalizePdfAscii(raw);
  if (!clean) return ["-"];
  if (clean.length <= maxChars) return [clean];

  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    if (!current) {
      current = word.length > maxChars ? word.slice(0, Math.max(1, maxChars - 1)) : word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current = `${current} ${word}`;
    } else {
      lines.push(current);
      if (lines.length >= maxLines) break;
      current = word.length > maxChars ? word.slice(0, Math.max(1, maxChars - 1)) : word;
    }
  }

  if (lines.length < maxLines && current) {
    lines.push(current);
  }

  const lastIdx = lines.length - 1;
  if (lastIdx >= 0 && lines.join(" ").length < clean.length) {
    const tail = lines[lastIdx] ?? "";
    lines[lastIdx] =
      tail.length >= maxChars ? `${tail.slice(0, Math.max(1, maxChars - 3))}...` : `${tail}...`;
  }

  return lines.length > 0 ? lines : ["-"];
}

function pdfTextOp(
  x: number,
  y: number,
  fontSize: number,
  fontKey: "F1" | "F2",
  text: string,
): string {
  return `BT /${fontKey} ${fontSize} Tf 1 0 0 1 ${x.toFixed(2)} ${y.toFixed(2)} Tm (${escapePdfString(normalizePdfAscii(text))}) Tj ET`;
}

export function buildEntryRosterPdfBytes(input: EntryRosterPdfInput): Uint8Array {
  const generatedLabel = normalizePdfAscii(
    input.generatedAtLabel ?? formatKolkataDateTime(new Date().toISOString()),
  );
  const titleText = normalizePdfAscii(input.title || "Techkriti 3.0 Gate Entry Roster");
  const subtitleText = `${normalizePdfAscii(input.filterSummary || "All Students")} | Generated: ${generatedLabel} | Total: ${input.rows.length}`;

  type PreparedRow = {
    rowHeight: number;
    cells: string[][];
  };

  const preparedRows: PreparedRow[] = input.rows.map((row, index) => {
    const cells = COLUMNS.map((col) => {
      if (col.key === "index") return [String(index + 1)];
      if (col.key === "gate") return [""];
      return wrapText(String(row[col.key] ?? "-"), col.maxChars, 2);
    });
    const maxLines = cells.reduce((max, lines) => Math.max(max, lines.length), 1);
    const rowHeight = maxLines > 1 ? 26 : 18;
    return { rowHeight, cells };
  });

  // Paginate rows cleanly
  const headerTopY = PAGE_HEIGHT - 68;
  const tableHeaderHeight = 20;
  const firstRowTopY = headerTopY - tableHeaderHeight;
  const minBottomY = 34;

  const pages: PreparedRow[][] = [];
  if (preparedRows.length === 0) {
    pages.push([]);
  } else {
    let currentPage: PreparedRow[] = [];
    let cursorY = firstRowTopY;
    for (const item of preparedRows) {
      if (currentPage.length > 0 && cursorY - item.rowHeight < minBottomY) {
        pages.push(currentPage);
        currentPage = [item];
        cursorY = firstRowTopY - item.rowHeight;
      } else {
        currentPage.push(item);
        cursorY -= item.rowHeight;
      }
    }
    if (currentPage.length > 0) pages.push(currentPage);
  }

  const totalPages = pages.length;
  const contentStreams: string[] = pages.map((pageRows, pageIndex) => {
    const ops: string[] = [];

    // Page title & filter metadata banner
    ops.push("0.08 0.11 0.16 rg");
    ops.push(pdfTextOp(MARGIN_X, PAGE_HEIGHT - 32, 13, "F2", titleText));
    ops.push("0.32 0.37 0.45 rg");
    ops.push(pdfTextOp(MARGIN_X, PAGE_HEIGHT - 48, 8.5, "F1", subtitleText));

    // Table header bar
    ops.push("0.93 0.95 0.98 rg");
    ops.push(
      `${MARGIN_X.toFixed(2)} ${(headerTopY - tableHeaderHeight).toFixed(2)} ${TABLE_WIDTH.toFixed(2)} ${tableHeaderHeight.toFixed(2)} re f`,
    );
    ops.push("0.75 0.79 0.85 RG 0.6 w");
    ops.push(
      `${MARGIN_X.toFixed(2)} ${(headerTopY - tableHeaderHeight).toFixed(2)} m ${(MARGIN_X + TABLE_WIDTH).toFixed(2)} ${(headerTopY - tableHeaderHeight).toFixed(2)} l S`,
    );

    let colX = MARGIN_X;
    ops.push("0.08 0.11 0.16 rg");
    for (const col of COLUMNS) {
      ops.push(pdfTextOp(colX + 4, headerTopY - 13.5, 8, "F2", col.label));
      colX += col.width;
    }

    // Data rows
    let y = firstRowTopY;
    if (pageRows.length === 0) {
      ops.push("0.38 0.42 0.49 rg");
      ops.push(
        pdfTextOp(
          MARGIN_X + 6,
          y - 16,
          9,
          "F1",
          "No matching participants for the selected filters.",
        ),
      );
    } else {
      for (let rIdx = 0; rIdx < pageRows.length; rIdx += 1) {
        const item = pageRows[rIdx]!;
        const rowBottomY = y - item.rowHeight;

        if (rIdx % 2 === 1) {
          ops.push("0.975 0.98 0.99 rg");
          ops.push(
            `${MARGIN_X.toFixed(2)} ${rowBottomY.toFixed(2)} ${TABLE_WIDTH.toFixed(2)} ${item.rowHeight.toFixed(2)} re f`,
          );
        }

        // Hairline row separator
        ops.push("0.88 0.90 0.94 RG 0.4 w");
        ops.push(
          `${MARGIN_X.toFixed(2)} ${rowBottomY.toFixed(2)} m ${(MARGIN_X + TABLE_WIDTH).toFixed(2)} ${rowBottomY.toFixed(2)} l S`,
        );

        let cellX = MARGIN_X;
        for (let cIdx = 0; cIdx < COLUMNS.length; cIdx += 1) {
          const col = COLUMNS[cIdx]!;
          const lines = item.cells[cIdx] ?? [""];
          if (col.key === "gate") {
            const boxSize = 9;
            const boxX = cellX + 8;
            const boxY = y - 13.5;
            ops.push("0.45 0.50 0.58 RG 0.7 w");
            ops.push(`${boxX.toFixed(2)} ${boxY.toFixed(2)} ${boxSize} ${boxSize} re S`);
            ops.push("0.35 0.40 0.48 rg");
            ops.push(pdfTextOp(boxX + 13, boxY + 1.5, 7.5, "F1", "OK"));
          } else {
            ops.push(
              col.key === "participantCode" || col.key === "fullName"
                ? "0.08 0.11 0.16 rg"
                : "0.22 0.27 0.34 rg",
            );
            for (let lIdx = 0; lIdx < lines.length; lIdx += 1) {
              const lineY = y - 11.5 - lIdx * 9.5;
              ops.push(
                pdfTextOp(
                  cellX + 4,
                  lineY,
                  col.key === "participantCode" ? 7.5 : 8,
                  col.key === "participantCode" ? "F2" : "F1",
                  lines[lIdx] ?? "",
                ),
              );
            }
          }
          cellX += col.width;
        }
        y = rowBottomY;
      }
    }

    // Footer
    ops.push("0.45 0.49 0.56 rg");
    ops.push(
      pdfTextOp(
        MARGIN_X,
        16,
        7.5,
        "F1",
        "Techkriti 3.0 Offline Gate Backup Roster - Confirm ID card + [OK] checkbox at gate if offline.",
      ),
    );
    ops.push(
      pdfTextOp(
        PAGE_WIDTH - MARGIN_X - 65,
        16,
        7.5,
        "F1",
        `Page ${pageIndex + 1} of ${totalPages}`,
      ),
    );

    return ops.join("\n");
  });

  // Assemble PDF 1.4 objects with exact UTF-8 byte offsets
  const encoder = new TextEncoder();
  const pageObjIds = contentStreams.map((_, idx) => 5 + idx * 2);
  const objects: string[] = [];

  // 1: Catalog
  objects.push("1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n");
  // 2: Pages
  objects.push(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${totalPages} >>\nendobj\n`,
  );
  // 3: Helvetica
  objects.push(
    "3 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>\nendobj\n",
  );
  // 4: Helvetica-Bold
  objects.push(
    "4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>\nendobj\n",
  );

  for (let i = 0; i < contentStreams.length; i += 1) {
    const pageId = 5 + i * 2;
    const streamId = pageId + 1;
    const streamText = contentStreams[i]!;
    const streamLen = encoder.encode(streamText).length;

    objects.push(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE_WIDTH} ${PAGE_HEIGHT}] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${streamId} 0 R >>\nendobj\n`,
    );
    objects.push(
      `${streamId} 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamText}\nendstream\nendobj\n`,
    );
  }

  const chunks: Uint8Array[] = [];
  const header = new Uint8Array([
    0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x34, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a,
  ]);
  chunks.push(header);
  let byteOffset = header.length;

  const offsets: number[] = [0];
  for (const objStr of objects) {
    offsets.push(byteOffset);
    const bytes = encoder.encode(objStr);
    chunks.push(bytes);
    byteOffset += bytes.length;
  }

  const xrefOffset = byteOffset;
  const totalObjects = objects.length + 1;
  let xref = `xref\n0 ${totalObjects}\n0000000000 65535 f \n`;
  for (let i = 1; i < offsets.length; i += 1) {
    xref += `${String(offsets[i]).padStart(10, "0")} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${totalObjects} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;
  chunks.push(encoder.encode(xref + trailer));

  const totalBytes = chunks.reduce((sum, arr) => sum + arr.length, 0);
  const out = new Uint8Array(totalBytes);
  let pos = 0;
  for (const arr of chunks) {
    out.set(arr, pos);
    pos += arr.length;
  }
  return out;
}

export function downloadEntryRosterPdf(input: EntryRosterPdfInput & { filename: string }): void {
  const bytes = buildEntryRosterPdfBytes(input);
  const buffer = bytes.buffer.slice(
    bytes.byteOffset,
    bytes.byteOffset + bytes.byteLength,
  ) as ArrayBuffer;
  const blob = new Blob([buffer], { type: "application/pdf" });
  const url = URL.createObjectURL(blob);
  const safeName =
    normalizePdfAscii(input.filename || "techkriti-entry-roster.pdf")
      .replace(/[^a-zA-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "") || "techkriti-entry-roster.pdf";
  const a = document.createElement("a");
  a.href = url;
  a.download = safeName.endsWith(".pdf") ? safeName : `${safeName}.pdf`;
  a.rel = "noopener";
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
