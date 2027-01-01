import ExcelJS from 'exceljs';
import { normalizeCategoryAssignments, stockSkuKey } from '../utils/inventory';

function triggerDownload(buffer, filename) {
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function normalizeHeader(h) {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]/g, '');
}

function normalizeText(v) {
  return String(v || '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function cellToString(val) {
  if (val === null || val === undefined) return '';
  if (val instanceof Date) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'object') {
    if (val.text !== undefined) return String(val.text).trim();
    if (val.result !== undefined) return cellToString(val.result);
    if (Array.isArray(val.richText)) return val.richText.map((r) => r.text).join('').trim();
  }
  return String(val).trim();
}

function cleanArgb(hex, fallback = '6D28D9') {
  const clean = String(hex || fallback).replace('#', '').toUpperCase().padEnd(6, '0').slice(0, 6);
  return `FF${clean}`;
}

function todayISO() {
  const d = new Date();
  const tzOffset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tzOffset).toISOString().slice(0, 10);
}

function dateObjToISO(d) {
  // ExcelJS parses Excel date cells as UTC midnight (00:00:00.000Z).
  // Read UTC parts for exact UTC midnight, local parts otherwise (prevents IST off-by-1 day).
  const isUtcMidnight =
    d.getUTCHours() === 0 && d.getUTCMinutes() === 0 && d.getUTCSeconds() === 0;
  const y = isUtcMidnight ? d.getUTCFullYear() : d.getFullYear();
  const m = String((isUtcMidnight ? d.getUTCMonth() : d.getMonth()) + 1).padStart(2, '0');
  const day = String(isUtcMidnight ? d.getUTCDate() : d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function excelSerialToISO(serial) {
  // Excel 1900 epoch (with Lotus 1-2-3 leap year bug offset)
  const utcDays = Math.floor(serial - 25569);
  const dt = new Date(utcDays * 86400 * 1000);
  if (Number.isNaN(dt.getTime())) return null;
  return dateObjToISO(dt);
}

/**
 * Parses Excel date cells, Excel serial numbers, YYYY-MM-DD, DD-MM-YYYY, or DD/MM/YYYY.
 * Blank returns { empty: true, value: defaultDate }.
 * Invalid non-blank returns { empty: false, invalid: true, reason }.
 */
function parseOptionalDate(raw, defaultDate = todayISO()) {
  const unwrapped =
    raw && typeof raw === 'object' && !(raw instanceof Date) && raw.result !== undefined
      ? raw.result
      : raw;

  if (unwrapped instanceof Date && !Number.isNaN(unwrapped.getTime())) {
    return { empty: false, invalid: false, value: dateObjToISO(unwrapped) };
  }
  if (typeof unwrapped === 'number' && unwrapped > 20000 && unwrapped < 80000) {
    const iso = excelSerialToISO(unwrapped);
    if (iso) return { empty: false, invalid: false, value: iso };
  }

  const s = cellToString(unwrapped);
  if (s === '') {
    return { empty: true, invalid: false, value: defaultDate };
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) {
    const dt = new Date(`${s}T00:00:00Z`);
    if (!Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === s) {
      return { empty: false, invalid: false, value: s };
    }
    return { empty: false, invalid: true, reason: `Invalid Date "${s}". Use YYYY-MM-DD or DD-MM-YYYY.` };
  }
  const m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) {
    const [, dd, mm, yyyy] = m;
    const iso = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    const dt = new Date(`${iso}T00:00:00Z`);
    if (!Number.isNaN(dt.getTime()) && dt.toISOString().slice(0, 10) === iso) {
      return { empty: false, invalid: false, value: iso };
    }
    return { empty: false, invalid: true, reason: `Invalid Date "${s}". Use YYYY-MM-DD or DD-MM-YYYY.` };
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    return { empty: false, invalid: false, value: dateObjToISO(parsed) };
  }
  return { empty: false, invalid: true, reason: `Invalid Date "${s}". Use YYYY-MM-DD or DD-MM-YYYY.` };
}

function parseNonNegativeInt(raw) {
  const s = cellToString(raw);
  if (s === '') return { empty: true, value: null };
  // Reject non-numeric strings or decimals
  if (!/^-?\d+(\.0+)?$/.test(s)) {
    return { empty: false, invalid: true, raw: s, reason: `Invalid number "${s}". Enter a whole number ≥ 0.` };
  }
  const num = Number(s);
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { empty: false, invalid: true, raw: s, reason: `Invalid number "${s}". Enter a whole number ≥ 0.` };
  }
  if (num < 0) {
    return { empty: false, invalid: true, raw: s, reason: `Negative quantity "${s}" is not allowed.` };
  }
  return { empty: false, invalid: false, value: num };
}

function parsePositiveInt(raw) {
  const s = cellToString(raw);
  if (s === '') return { empty: true, invalid: true, raw: s, reason: 'Quantity is required.' };
  if (!/^-?\d+(\.0+)?$/.test(s)) {
    return { empty: false, invalid: true, raw: s, reason: `Invalid Quantity "${s}". Enter a whole number ≥ 1.` };
  }
  const num = Number(s);
  if (!Number.isFinite(num) || !Number.isInteger(num) || num <= 0) {
    return { empty: false, invalid: true, raw: s, reason: `Invalid Quantity "${s}". Must be a whole number ≥ 1.` };
  }
  return { empty: false, invalid: false, value: num };
}

function generateImportFingerprint(items = []) {
  const payload = items
    .map((x) => x.toLowerCase())
    .sort()
    .join('|');
  let hash = 5381;
  for (let i = 0; i < payload.length; i += 1) {
    hash = ((hash << 5) + hash) + payload.charCodeAt(i);
    hash |= 0;
  }
  return `FP-${(hash >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

/**
 * Returns latest stock arrival quantity for each (uniformTypeId, sizeId) key
 */
function buildRecentArrivalMap(stockArrivals = []) {
  const map = new Map();
  // Sort ascending so newer date / later arrival wins
  const sorted = [...stockArrivals].sort((a, b) => {
    const da = String(a.date || '');
    const db = String(b.date || '');
    if (da !== db) return da.localeCompare(db);
    return String(a.createdAt || a.id || '').localeCompare(String(b.createdAt || b.id || ''));
  });
  sorted.forEach((arr) => {
    if (!arr.uniformTypeId || !arr.sizeId) return;
    map.set(stockSkuKey(arr.uniformTypeId, arr.sizeId), Number(arr.quantity) || 0);
  });
  return map;
}

/* ========================================================================== */
/* 1. STOCK UPDATE TEMPLATE & IMPORT (Add / Replace Methods)                  */
/* ========================================================================== */

export const STOCK_UPDATE_HEADERS = [
  'S.No',
  'Common Uniform Item',
  'Uniform Type',
  'Size',
  'Current Available Stock',
  'Recent Stock Arrival',
  'Quantity To Add',
  'Replace With Total Stock',
  'Date',
];

export async function downloadStockUpdateTemplate(state, inventoryLedger = [], primaryHex = '#6d28d9') {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = state?.settings?.appName || 'UniformVault';
  workbook.created = new Date();

  const argbPrimary = cleanArgb(primaryHex, '6D28D9');
  const recentMap = buildRecentArrivalMap(state?.stockArrivals || []);

  const sheet = workbook.addWorksheet('Stock Update');
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  // Column widths
  const widths = [8, 22, 26, 12, 22, 20, 18, 24, 16];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });

  // Header row (cols 1-6 reference, cols 7-9 editable highlights)
  const hRow = sheet.getRow(1);
  hRow.height = 30;
  STOCK_UPDATE_HEADERS.forEach((label, i) => {
    const c = hRow.getCell(i + 1);
    c.value = label;
    const isAddCol = i === 6;
    const isReplaceCol = i === 7;
    const isDateCol = i === 8;
    c.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: {
        argb: isAddCol ? 'FF059669' : isReplaceCol ? 'FFD97706' : isDateCol ? 'FF0284C7' : argbPrimary,
      },
    };
    c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    c.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  // Populate every configured inventory combination
  const rows = inventoryLedger || [];
  rows.forEach((rec, idx) => {
    const row = sheet.getRow(idx + 2);
    row.height = 22;
    const recentArrival = recentMap.get(stockSkuKey(rec.uniformTypeId, rec.sizeId)) ?? 0;

    const values = [
      idx + 1,
      rec.commonItemName || 'Other',
      rec.uniformTypeName || '',
      rec.sizeLabel || '',
      Number(rec.availableStock || 0),
      recentArrival,
      '', // Quantity To Add (editable)
      '', // Replace With Total Stock (editable)
      '', // Date (REQUIRED for every updated row — YYYY-MM-DD or DD-MM-YYYY)
    ];

    values.forEach((val, cIdx) => {
      const cell = row.getCell(cIdx + 1);
      cell.value = val;
      const isEditable = cIdx >= 6;
      const isNum = cIdx === 0 || cIdx === 4 || cIdx === 5;
      cell.font = {
        name: 'Calibri',
        size: 10,
        bold: cIdx === 2 || cIdx === 4,
        color: { argb: isEditable ? 'FF0F172A' : 'FF334155' },
      };
      cell.fill = {
        type: 'pattern',
        pattern: 'solid',
        fgColor: {
          argb:
            cIdx === 6
              ? 'FFECFDF5'
              : cIdx === 7
              ? 'FFFFFBEB'
              : cIdx === 8
              ? 'FFF0F9FF'
              : idx % 2 === 1
              ? 'FFF8FAFC'
              : 'FFFFFFFF',
        },
      };
      cell.alignment = {
        vertical: 'middle',
        horizontal: cIdx === 0 || cIdx === 3 || isEditable ? 'center' : isNum ? 'right' : 'left',
      };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
        right: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      };
      if (cIdx === 6 || cIdx === 7) {
        cell.numFmt = '0';
      } else if (cIdx === 8) {
        cell.numFmt = 'yyyy-mm-dd';
      }
    });
  });

  // Format Guide sheet
  const guide = workbook.addWorksheet('Instructions');
  guide.getRow(1).getCell(1).value = 'Stock Update Excel — Instructions & Rules';
  guide.getRow(1).getCell(1).font = { name: 'Calibri', size: 14, bold: true, color: { argb: argbPrimary } };
  guide.mergeCells(1, 1, 1, 2);
  guide.getColumn(1).width = 30;
  guide.getColumn(2).width = 66;

  const guideLines = [
    ['Columns 1 to 6 (Reference)', 'Do NOT edit Common Uniform Item, Uniform Type, Size, Current Available Stock, or Recent Stock Arrival.'],
    ['Method 1 — Quantity To Add', 'Enter a whole number (≥ 0) to ADD to existing stock. Example: Existing 100 + Add 50 = 150.'],
    ['Method 2 — Replace With Total Stock', 'Enter a whole number (≥ 0) to REPLACE existing total stock. Example: Existing 100, Replace 180 = 180.'],
    ['Date (Required for Updates)', 'Enter the exact update date in YYYY-MM-DD or DD-MM-YYYY format (e.g. 2026-12-31). Stock is recorded strictly on the date you enter.'],
    ['Leave Both Blank', 'Rows where both update columns are blank will remain UNCHANGED.'],
    ['Important Rules', 'Do NOT fill both "Quantity To Add" and "Replace With Total Stock" in the same row. Negative numbers & duplicate rows are rejected.'],
    ['Zero Stock Allowed', 'Entering 0 under "Replace With Total Stock" sets available stock to 0.'],
  ];

  guide.getRow(3).values = ['Rule', 'Description'];
  guide.getRow(3).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  guide.getRow(3).eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argbPrimary } };
  });
  guideLines.forEach((line, i) => {
    const r = guide.getRow(4 + i);
    r.values = line;
    r.height = 28;
    r.eachCell((cell) => {
      cell.alignment = { vertical: 'middle', wrapText: true };
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
    });
  });

  const buffer = await workbook.xlsx.writeBuffer();
  const dateTag = new Date().toISOString().slice(0, 10);
  triggerDownload(buffer, `Stock_Update_Template_${dateTag}.xlsx`);
}

export async function parseStockUpdateExcel(file, state, inventoryLedger = []) {
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) {
    throw new Error('The uploaded Excel file is empty or contains no stock rows.');
  }

  // Map normalized headers -> column index
  const headerMap = new Map();
  sheet.getRow(1).eachCell((cell, colNumber) => {
    headerMap.set(normalizeHeader(cellToString(cell.value)), colNumber);
  });

  const resolveCol = (aliases, label, required = true) => {
    for (const key of aliases) {
      if (headerMap.has(normalizeHeader(key))) {
        return headerMap.get(normalizeHeader(key));
      }
    }
    if (required) {
      throw new Error(`Missing required column "${label}". Download the Stock Update Template and try again.`);
    }
    return null;
  };

  const colCommon = resolveCol(['Common Uniform Item', 'Common Item', 'Item'], 'Common Uniform Item');
  const colUniform = resolveCol(['Uniform Type', 'Uniform', 'Type'], 'Uniform Type');
  const colSize = resolveCol(['Size', 'Size Label'], 'Size');
  const colAdd = resolveCol(['Quantity To Add', 'Qty To Add', 'Add Stock', 'Add Quantity'], 'Quantity To Add');
  const colReplace = resolveCol(
    ['Replace With Total Stock', 'Replace Total Stock', 'Replace Stock', 'New Total Stock'],
    'Replace With Total Stock'
  );
  const colDate = resolveCol(['Date', 'Update Date', 'Arrival Date', 'Stock Date'], 'Date', true);

  const commonByName = new Map(
    (state.commonItems || []).map((c) => [normalizeText(c.name), c])
  );
  const sizeByLabel = new Map(
    (state.sizes || []).map((s) => [normalizeText(s.label), s])
  );
  const ledgerByKey = new Map(
    (inventoryLedger || []).map((r) => [stockSkuKey(r.uniformTypeId, r.sizeId), r])
  );

  const seenSkus = new Map(); // skuKey -> first rowNumber
  const updateRows = [];
  const errorRows = [];
  let unchangedCount = 0;

  for (let rIdx = 2; rIdx <= sheet.rowCount; rIdx += 1) {
    const row = sheet.getRow(rIdx);
    const commonName = cellToString(row.getCell(colCommon).value);
    const uniformName = cellToString(row.getCell(colUniform).value);
    const sizeLabel = cellToString(row.getCell(colSize).value);
    const addRaw = row.getCell(colAdd).value;
    const replaceRaw = row.getCell(colReplace).value;
    const dateRaw = colDate ? row.getCell(colDate).value : '';

    // Skip fully blank rows
    if (!commonName && !uniformName && !sizeLabel && cellToString(addRaw) === '' && cellToString(replaceRaw) === '') {
      continue;
    }

    if (!commonName || !uniformName || !sizeLabel) {
      errorRows.push({
        rowNumber: rIdx,
        reason: 'Missing Common Uniform Item, Uniform Type, or Size.',
      });
      continue;
    }

    const commonItem = commonByName.get(normalizeText(commonName));
    if (!commonItem) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Unknown Common Uniform Item "${commonName}".`,
      });
      continue;
    }

    const uniformType = (state.uniformTypes || []).find(
      (u) =>
        u.commonItemId === commonItem.id &&
        normalizeText(u.name) === normalizeText(uniformName)
    );
    if (!uniformType) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Unknown Uniform Type "${uniformName}" under "${commonItem.name}".`,
      });
      continue;
    }

    const sizeObj = sizeByLabel.get(normalizeText(sizeLabel));
    if (!sizeObj) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Unknown Size "${sizeLabel}".`,
      });
      continue;
    }
    if (!(uniformType.sizeIds || []).includes(sizeObj.id)) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Size "${sizeObj.label}" is not configured for "${uniformType.name}".`,
      });
      continue;
    }

    const skuKey = stockSkuKey(uniformType.id, sizeObj.id);
    if (seenSkus.has(skuKey)) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Duplicate inventory row for ${commonItem.name} → ${uniformType.name} (${sizeObj.label}). Already listed on Row ${seenSkus.get(skuKey)}.`,
      });
      continue;
    }
    seenSkus.set(skuKey, rIdx);

    const parsedAdd = parseNonNegativeInt(addRaw);
    const parsedReplace = parseNonNegativeInt(replaceRaw);

    if (parsedAdd.invalid) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Quantity To Add — ${parsedAdd.reason}`,
      });
      continue;
    }
    if (parsedReplace.invalid) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Replace With Total Stock — ${parsedReplace.reason}`,
      });
      continue;
    }

    if (!parsedAdd.empty && !parsedReplace.empty) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Both "Quantity To Add" (${parsedAdd.value}) and "Replace With Total Stock" (${parsedReplace.value}) are filled for ${uniformType.name} (${sizeObj.label}). Use only one method per row.`,
      });
      continue;
    }

    // Both blank -> keep unchanged
    if (parsedAdd.empty && parsedReplace.empty) {
      unchangedCount += 1;
      continue;
    }

    const parsedDate = parseOptionalDate(dateRaw, '');
    if (parsedDate.empty) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Date is required for ${uniformType.name} (${sizeObj.label}). Enter the exact stock update date (YYYY-MM-DD or DD-MM-YYYY).`,
      });
      continue;
    }
    if (parsedDate.invalid) {
      errorRows.push({
        rowNumber: rIdx,
        reason: parsedDate.reason,
      });
      continue;
    }

    const ledgerRow = ledgerByKey.get(skuKey);
    const existingStock = ledgerRow ? Number(ledgerRow.availableStock || 0) : 0;
    const isAdd = !parsedAdd.empty;
    const enteredQty = isAdd ? parsedAdd.value : parsedReplace.value;
    const finalStock = isAdd ? existingStock + enteredQty : enteredQty;

    updateRows.push({
      rowNumber: rIdx,
      skuKey,
      date: parsedDate.value,
      commonItemId: commonItem.id,
      commonItemName: commonItem.name,
      uniformTypeId: uniformType.id,
      uniformTypeName: uniformType.name,
      sizeId: sizeObj.id,
      sizeLabel: sizeObj.label,
      existingStock,
      method: isAdd ? 'ADD' : 'REPLACE',
      enteredQty,
      finalStock,
      minStock: ledgerRow?.minStock ?? uniformType.minStock ?? 10,
    });
  }

  return {
    updateRows,
    errorRows,
    unchangedCount,
    addCount: updateRows.filter((r) => r.method === 'ADD').length,
    replaceCount: updateRows.filter((r) => r.method === 'REPLACE').length,
  };
}

/* ========================================================================== */
/* 2. ISSUE IMPORT EXCEL (6 EXACT COLUMNS + AUTO UNIFORM TYPE MAPPING)        */
/* ========================================================================== */

export const ISSUE_IMPORT_HEADERS = [
  'Date',
  'Name',
  'ID',
  'Category',
  'Common Item',
  'Size',
  'Quantity',
];

export async function downloadIssueImportTemplate(state, primaryHex = '#6d28d9') {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = state?.settings?.appName || 'UniformVault';
  workbook.created = new Date();

  const argbPrimary = cleanArgb(primaryHex, '6D28D9');
  const sheet = workbook.addWorksheet('Issue Import');
  sheet.views = [{ state: 'frozen', ySplit: 1 }];

  const widths = [15, 24, 16, 18, 18, 12, 12];
  widths.forEach((w, i) => {
    sheet.getColumn(i + 1).width = w;
  });

  const hRow = sheet.getRow(1);
  hRow.height = 28;
  ISSUE_IMPORT_HEADERS.forEach((label, i) => {
    const c = hRow.getCell(i + 1);
    c.value = label;
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argbPrimary } };
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    c.border = {
      top: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      bottom: { style: 'medium', color: { argb: 'FF94A3B8' } },
      left: { style: 'thin', color: { argb: 'FFCBD5E1' } },
      right: { style: 'thin', color: { argb: 'FFCBD5E1' } },
    };
  });

  // Build helpful realistic sample rows using live Admin configuration when available
  const today = todayISO();
  const commonById = Object.fromEntries((state?.commonItems || []).map((c) => [c.id, c]));
  const uniById = Object.fromEntries((state?.uniformTypes || []).map((u) => [u.id, u]));
  const sizeById = Object.fromEntries((state?.sizes || []).map((s) => [s.id, s]));
  const activeCat = (state?.categories || []).find((c) => {
    if (c.active === false) return false;
    const assigned = normalizeCategoryAssignments(state?.categoryUniformMap?.[c.id]);
    return assigned.length > 0;
  });

  let sampleRows = [];
  if (activeCat) {
    const assigned = normalizeCategoryAssignments(state?.categoryUniformMap?.[activeCat.id])
      .map((a) => uniById[a.uniformTypeId])
      .filter((u) => u && u.active !== false);
    const firstTwo = assigned.slice(0, 2);
    firstTwo.forEach((u) => {
      const ciName = commonById[u.commonItemId]?.name || 'Item';
      const firstSize = (u.sizeIds || []).map((id) => sizeById[id]?.label).find(Boolean) || 'M';
      sampleRows.push([today, 'Arun', 'TR101', activeCat.name, ciName, firstSize, 2]);
    });
    firstTwo.forEach((u) => {
      const ciName = commonById[u.commonItemId]?.name || 'Item';
      const firstSize = (u.sizeIds || []).map((id) => sizeById[id]?.label).find(Boolean) || 'L';
      sampleRows.push([today, 'Kumar', '', activeCat.name, ciName, firstSize, 2]);
    });
  } else {
    sampleRows = [
      [today, 'Arun', 'TR101', 'Trainee', 'T-Shirt', 'M', 2],
      [today, 'Arun', 'TR101', 'Trainee', 'Pant', '32', 2],
      [today, 'Kumar', '', 'Trainee', 'T-Shirt', 'L', 2],
      [today, 'Kumar', '', 'Trainee', 'Pant', '34', 2],
    ];
  }

  sampleRows.forEach((vals, idx) => {
    const r = sheet.getRow(idx + 2);
    r.height = 21;
    vals.forEach((val, cIdx) => {
      const cell = r.getCell(cIdx + 1);
      cell.value = val;
      cell.font = { name: 'Calibri', size: 10 };
      cell.alignment = {
        vertical: 'middle',
        horizontal: cIdx === 0 || cIdx === 5 || cIdx === 6 ? 'center' : 'left',
      };
      if (cIdx === 0) cell.numFmt = 'yyyy-mm-dd';
      cell.border = { bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } } };
    });
  });

  // Sheet 2: Live Category -> Common Item -> Uniform Type Auto-Mapping Guide
  const mapSheet = workbook.addWorksheet('Category Mapping Guide');
  mapSheet.getRow(1).getCell(1).value = 'Live Category → Common Item → Uniform Type Mapping';
  mapSheet.getRow(1).getCell(1).font = { name: 'Calibri', size: 13, bold: true, color: { argb: argbPrimary } };
  mapSheet.mergeCells(1, 1, 1, 4);
  mapSheet.getRow(2).getCell(1).value =
    'Leave ID blank for Pending ID entries. Uniform Type is resolved automatically from this table.';
  mapSheet.getRow(2).getCell(1).font = { name: 'Calibri', size: 9.5, italic: true, color: { argb: 'FF64748B' } };
  mapSheet.mergeCells(2, 1, 2, 4);

  const mHeader = mapSheet.getRow(4);
  ['Category', 'Common Item', 'Auto-Resolved Uniform Type', 'Configured Sizes'].forEach((t, i) => {
    const cell = mHeader.getCell(i + 1);
    cell.value = t;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argbPrimary } };
  });
  [20, 18, 28, 34].forEach((w, i) => {
    mapSheet.getColumn(i + 1).width = w;
  });

  let mr = 5;
  (state?.categories || [])
    .filter((c) => c.active !== false)
    .forEach((cat) => {
      const assigned = normalizeCategoryAssignments(state?.categoryUniformMap?.[cat.id]);
      assigned.forEach(({ uniformTypeId }) => {
        const u = uniById[uniformTypeId];
        if (!u || u.active === false) return;
        const ciName = commonById[u.commonItemId]?.name || '—';
        const sizesTxt = (u.sizeIds || [])
          .map((id) => sizeById[id]?.label)
          .filter(Boolean)
          .join(', ');
        mapSheet.getRow(mr).values = [cat.name, ciName, u.name, sizesTxt];
        mr += 1;
      });
    });

  const buffer = await workbook.xlsx.writeBuffer();
  triggerDownload(buffer, `Issue_Import_Template_${new Date().toISOString().slice(0, 10)}.xlsx`);
}

export async function parseIssueImportExcel(file, state, inventoryLedger = []) {
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) {
    throw new Error('The uploaded Excel file is empty or contains no issue rows.');
  }

  const headerMap = new Map();
  sheet.getRow(1).eachCell((cell, colNumber) => {
    headerMap.set(normalizeHeader(cellToString(cell.value)), colNumber);
  });

  const resolveCol = (aliases, label, required = true) => {
    for (const key of aliases) {
      if (headerMap.has(normalizeHeader(key))) {
        return headerMap.get(normalizeHeader(key));
      }
    }
    if (required) {
      throw new Error(`Missing required column "${label}". Download the Issue Import Template and try again.`);
    }
    return null;
  };

  const colDate = resolveCol(['Date', 'Issue Date'], 'Date', false);
  const colName = resolveCol(['Name', 'Trainee Name', 'Employee Name', 'Full Name'], 'Name', false);
  const colId = resolveCol(['ID', 'Trainee ID', 'Employee ID', 'Emp ID'], 'ID', false);
  const colCategory = resolveCol(['Category', 'Department'], 'Category', true);
  const colCommon = resolveCol(['Common Item', 'Common Uniform Item', 'Item'], 'Common Item', true);
  const colSize = resolveCol(['Size', 'Size Label'], 'Size', true);
  const colQty = resolveCol(['Quantity', 'Qty', 'Count'], 'Quantity', true);

  const catByName = new Map(
    (state.categories || []).map((c) => [normalizeText(c.name), c])
  );
  const commonByName = new Map(
    (state.commonItems || []).map((c) => [normalizeText(c.name), c])
  );
  const uniById = Object.fromEntries((state.uniformTypes || []).map((u) => [u.id, u]));
  const sizeByLabel = new Map(
    (state.sizes || []).map((s) => [normalizeText(s.label), s])
  );
  const ledgerByKey = new Map(
    (inventoryLedger || []).map((r) => [stockSkuKey(r.uniformTypeId, r.sizeId), r])
  );

  const resolvedRows = [];
  const errorRows = [];
  const fpParts = [];

  for (let rIdx = 2; rIdx <= sheet.rowCount; rIdx += 1) {
    const row = sheet.getRow(rIdx);
    const dateRaw = colDate ? row.getCell(colDate).value : '';
    const name = colName ? cellToString(row.getCell(colName).value) : '';
    const employeeId = colId ? cellToString(row.getCell(colId).value) : '';
    const categoryName = cellToString(row.getCell(colCategory).value);
    const commonItemName = cellToString(row.getCell(colCommon).value);
    const sizeLabel = cellToString(row.getCell(colSize).value);
    const qtyRaw = row.getCell(colQty).value;

    // Skip fully blank rows
    if (!cellToString(dateRaw) && !name && !employeeId && !categoryName && !commonItemName && !sizeLabel && cellToString(qtyRaw) === '') {
      continue;
    }

    const rowErrors = [];
    const parsedDate = parseOptionalDate(dateRaw);
    if (parsedDate.invalid) rowErrors.push(parsedDate.reason);
    if (!categoryName) rowErrors.push('Category is mandatory.');
    if (!commonItemName) rowErrors.push('Common Item is mandatory.');
    if (!sizeLabel) rowErrors.push('Size is mandatory.');

    const parsedQty = parsePositiveInt(qtyRaw);
    if (parsedQty.invalid) rowErrors.push(parsedQty.reason);

    if (rowErrors.length > 0) {
      errorRows.push({ rowNumber: rIdx, reason: rowErrors.join(' ') });
      continue;
    }

    const category = catByName.get(normalizeText(categoryName));
    if (!category) {
      errorRows.push({ rowNumber: rIdx, reason: `Unknown Category "${categoryName}".` });
      continue;
    }
    if (category.active === false) {
      errorRows.push({ rowNumber: rIdx, reason: `Category "${category.name}" is inactive.` });
      continue;
    }

    const commonItem = commonByName.get(normalizeText(commonItemName));
    if (!commonItem) {
      errorRows.push({ rowNumber: rIdx, reason: `Unknown Common Item "${commonItemName}".` });
      continue;
    }
    if (commonItem.active === false) {
      errorRows.push({ rowNumber: rIdx, reason: `Common Item "${commonItem.name}" is inactive.` });
      continue;
    }

    // Automatic Uniform Type Resolution from Category-to-Uniform mapping
    const assignments = normalizeCategoryAssignments(state.categoryUniformMap?.[category.id]);
    const matchingTypes = assignments
      .map((a) => uniById[a.uniformTypeId])
      .filter((u) => u && u.active !== false && u.commonItemId === commonItem.id);

    if (matchingTypes.length === 0) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `No Uniform Type assigned under Category "${category.name}" for Common Item "${commonItem.name}". Configure it in Admin Panel → Category Assignment.`,
      });
      continue;
    }
    if (matchingTypes.length > 1) {
      const names = matchingTypes.map((u) => u.name).join(', ');
      errorRows.push({
        rowNumber: rIdx,
        reason: `Ambiguous mapping: Category "${category.name}" has multiple Uniform Types (${names}) for Common Item "${commonItem.name}". Keep only one mapped in Admin Panel to auto-resolve.`,
      });
      continue;
    }

    const resolvedUniformType = matchingTypes[0];
    const sizeObj = sizeByLabel.get(normalizeText(sizeLabel));
    if (!sizeObj) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Unknown Size "${sizeLabel}".`,
      });
      continue;
    }
    if (!(resolvedUniformType.sizeIds || []).includes(sizeObj.id)) {
      errorRows.push({
        rowNumber: rIdx,
        reason: `Size "${sizeObj.label}" is not configured for "${resolvedUniformType.name}".`,
      });
      continue;
    }

    const skuKey = stockSkuKey(resolvedUniformType.id, sizeObj.id);
    const availableStock = ledgerByKey.get(skuKey)?.availableStock ?? 0;

    fpParts.push(`${parsedDate.value}|${name}|${employeeId}|${category.id}|${resolvedUniformType.id}|${sizeObj.id}|${parsedQty.value}`);

    resolvedRows.push({
      rowNumber: rIdx,
      date: parsedDate.value,
      name: name.trim(),
      employeeId: employeeId.trim(),
      idStatus: employeeId.trim() ? 'ID Assigned' : 'Pending ID',
      categoryId: category.id,
      categoryName: category.name,
      commonItemId: commonItem.id,
      commonItemName: commonItem.name,
      uniformTypeId: resolvedUniformType.id,
      uniformTypeName: resolvedUniformType.name,
      sizeId: sizeObj.id,
      sizeLabel: sizeObj.label,
      quantity: parsedQty.value,
      skuKey,
      availableStock,
    });
  }

  // Track cumulative demand across the entire upload per SKU
  const totalDemandBySku = new Map();
  resolvedRows.forEach((r) => {
    totalDemandBySku.set(r.skuKey, (totalDemandBySku.get(r.skuKey) || 0) + r.quantity);
  });

  // Group rows by trainee + Date (ID+Category+Date when ID provided, else Name+Category+Date for Pending ID)
  const groupMap = new Map();
  resolvedRows.forEach((r) => {
    const groupKey = r.employeeId
      ? `id::${normalizeText(r.employeeId)}::${r.categoryId}::${r.date}`
      : r.name
      ? `pending::${normalizeText(r.name)}::${r.categoryId}::${r.date}`
      : `unnamed::row_${r.rowNumber}::${r.categoryId}::${r.date}`;

    if (!groupMap.has(groupKey)) {
      groupMap.set(groupKey, {
        groupKey,
        issueDate: r.date,
        employeeName: r.name,
        employeeId: r.employeeId,
        idStatus: r.idStatus,
        categoryId: r.categoryId,
        categoryName: r.categoryName,
        rows: [],
        hasStockIssue: false,
        nameMismatchWarning: false,
      });
    }

    const group = groupMap.get(groupKey);
    if (r.employeeId && normalizeText(group.employeeName) !== normalizeText(r.name)) {
      group.nameMismatchWarning = true;
    }

    const totalSkuRequested = totalDemandBySku.get(r.skuKey) || 0;
    const rowShort = r.quantity > r.availableStock;
    const cumulativeShort = totalSkuRequested > r.availableStock;

    let status = 'Ready';
    if (rowShort) {
      status = `Insufficient (Avail: ${r.availableStock}, Need: ${r.quantity})`;
      group.hasStockIssue = true;
    } else if (cumulativeShort) {
      status = `Batch Short (Avail: ${r.availableStock}, Total Excel Need: ${totalSkuRequested})`;
      group.hasStockIssue = true;
    }

    group.rows.push({
      ...r,
      totalSkuRequested,
      isShort: rowShort || cumulativeShort,
      status,
    });
  });

  const traineeGroups = Array.from(groupMap.values());
  const insufficientRowCount = resolvedRows.filter((r) => {
    const tot = totalDemandBySku.get(r.skuKey) || 0;
    return tot > r.availableStock;
  }).length;
  const blockedTraineeCount = traineeGroups.filter((g) => g.hasStockIssue).length;
  const pendingIdCount = traineeGroups.filter((g) => g.idStatus === 'Pending ID').length;
  const totalQuantity = resolvedRows.reduce((s, r) => s + r.quantity, 0);
  const fingerprint = fpParts.length ? generateImportFingerprint(fpParts) : '';

  return {
    traineeGroups,
    resolvedRows,
    errorRows,
    summary: {
      totalTrainees: traineeGroups.length,
      totalUniformEntries: resolvedRows.length,
      totalQuantity,
      pendingIdCount,
      invalidRows: errorRows.length,
      insufficientRowCount,
      blockedTraineeCount,
    },
    fingerprint,
  };
}

/* ========================================================================== */
/* LEGACY EXPORTS (kept for backwards safety if referenced elsewhere)         */
/* ========================================================================== */
export const IMPORT_SCHEMAS = {
  stock: {
    title: 'Import Stock Excel',
    filename: 'Stock_Update_Template.xlsx',
    columns: [],
    sampleRows: [],
  },
  issues: {
    title: 'Import Issue Excel',
    filename: 'Issue_Import_Template.xlsx',
    columns: [],
    sampleRows: [],
  },
};

export async function downloadImportTemplate(mode = 'stock', primaryHex = '#6d28d9') {
  if (mode === 'issues') return downloadIssueImportTemplate({}, primaryHex);
  return downloadStockUpdateTemplate({}, [], primaryHex);
}

export async function parseExcelImport() {
  throw new Error('Use parseStockUpdateExcel or parseIssueImportExcel.');
}
