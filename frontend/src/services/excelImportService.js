import ExcelJS from 'exceljs';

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

function parseDateValue(val) {
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  const s = cellToString(val);
  if (!s) return new Date().toISOString().slice(0, 10);
  // YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  // DD-MM-YYYY or DD/MM/YYYY
  const m = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (m) {
    const [, dd, mm, yyyy] = m;
    return `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
  }
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return null;
}

export const IMPORT_SCHEMAS = {
  stock: {
    title: 'Import Stock Data (Excel)',
    filename: 'Stock_Import_Template.xlsx',
    description:
      'Upload current stock quantities. Missing Common Items, Uniform Types, and Sizes are created automatically.',
    columns: [
      { key: 'commonItem', label: 'Common Item', required: true, width: 18, note: 'e.g. T-Shirt, Pant, Shoes' },
      { key: 'uniformType', label: 'Uniform Type', required: true, width: 22, note: 'e.g. Round Neck T-Shirt' },
      { key: 'size', label: 'Size', required: true, width: 12, note: 'e.g. M, L, XL, 32, 9, Free Size' },
      { key: 'availableStock', label: 'Available Stock', required: true, width: 16, note: 'Whole number ≥ 0' },
      { key: 'minStock', label: 'Min Stock', required: false, width: 13, note: 'Optional (default: 10)' },
      { key: 'purchasePrice', label: 'Unit Price', required: false, width: 13, note: 'Optional (default: 0)' },
    ],
    sampleRows: [
      { commonItem: 'T-Shirt', uniformType: 'Round Neck T-Shirt', size: 'M', availableStock: 45, minStock: 15, purchasePrice: 260 },
      { commonItem: 'T-Shirt', uniformType: 'Round Neck T-Shirt', size: 'L', availableStock: 50, minStock: 15, purchasePrice: 260 },
      { commonItem: 'Pant', uniformType: 'Formal Pant', size: '32', availableStock: 35, minStock: 12, purchasePrice: 450 },
      { commonItem: 'Shoes', uniformType: 'Safety Shoes', size: '9', availableStock: 20, minStock: 10, purchasePrice: 1150 },
      { commonItem: 'Belt', uniformType: 'Uniform Belt', size: 'Free Size', availableStock: 40, minStock: 15, purchasePrice: 180 },
    ],
  },
  issues: {
    title: 'Import Issued Uniforms (Excel)',
    filename: 'Issued_Uniforms_Import_Template.xlsx',
    description:
      'Bulk push uniform issue entries. Leave ID blank for Pending ID entries. Rows sharing the same Date + Name + Category are grouped into one transaction.',
    columns: [
      { key: 'date', label: 'Date', required: true, width: 15, note: 'YYYY-MM-DD or DD-MM-YYYY' },
      { key: 'name', label: 'Name', required: true, width: 20, note: 'Employee / Trainee full name' },
      { key: 'employeeId', label: 'ID', required: false, width: 14, note: 'Optional (blank = Pending ID)' },
      { key: 'category', label: 'Category', required: true, width: 16, note: 'e.g. Trainee, Security, Production' },
      { key: 'commonItem', label: 'Common Item', required: true, width: 16, note: 'e.g. T-Shirt, Pant, Shoes' },
      { key: 'uniformType', label: 'Uniform Type', required: true, width: 22, note: 'e.g. Round Neck T-Shirt' },
      { key: 'size', label: 'Size', required: true, width: 12, note: 'e.g. M, 32, 9' },
      { key: 'quantity', label: 'Quantity', required: true, width: 12, note: 'Whole number ≥ 1' },
      { key: 'remarks', label: 'Remarks', required: false, width: 24, note: 'Optional note' },
    ],
    sampleRows: [
      { date: '2026-12-28', name: 'Arun Kumar', employeeId: 'TR-101', category: 'Trainee', commonItem: 'T-Shirt', uniformType: 'Round Neck T-Shirt', size: 'M', quantity: 2, remarks: 'Onboarding kit' },
      { date: '2026-12-28', name: 'Arun Kumar', employeeId: 'TR-101', category: 'Trainee', commonItem: 'Pant', uniformType: 'Formal Pant', size: '32', quantity: 2, remarks: 'Onboarding kit' },
      { date: '2026-12-29', name: 'Divya Menon', employeeId: '', category: 'Trainee', commonItem: 'Shoes', uniformType: 'Sports Shoes', size: '7', quantity: 1, remarks: 'ID pending HR' },
    ],
  },
};

export async function downloadImportTemplate(mode = 'stock', primaryHex = '#6d28d9') {
  const schema = IMPORT_SCHEMAS[mode] || IMPORT_SCHEMAS.stock;
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'UniformVault';
  workbook.created = new Date();

  const argbPrimary = `FF${(primaryHex || '#6d28d9').replace('#', '').toUpperCase().padEnd(6, '0').slice(0, 6)}`;

  // Sheet 1: Data Template with sample rows
  const sheet = workbook.addWorksheet('Data');
  const hRow = sheet.getRow(1);
  hRow.height = 26;
  schema.columns.forEach((col, i) => {
    const c = hRow.getCell(i + 1);
    c.value = col.label;
    c.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argbPrimary } };
    c.alignment = { vertical: 'middle', horizontal: 'center' };
    sheet.getColumn(i + 1).width = col.width;
  });

  schema.sampleRows.forEach((sample, idx) => {
    const row = sheet.getRow(idx + 2);
    row.height = 21;
    schema.columns.forEach((col, cIdx) => {
      const c = row.getCell(cIdx + 1);
      c.value = sample[col.key] ?? '';
      c.font = { name: 'Calibri', size: 10 };
      c.alignment = { vertical: 'middle', horizontal: typeof sample[col.key] === 'number' ? 'right' : 'left' };
      c.border = { bottom: { style: 'thin', color: { argb: 'FFE5E7EB' } } };
    });
  });

  // Sheet 2: Format Guide
  const guide = workbook.addWorksheet('Format Guide');
  guide.getRow(1).getCell(1).value = `${schema.title} — Column Format Guide`;
  guide.getRow(1).getCell(1).font = { name: 'Calibri', size: 13, bold: true };
  guide.mergeCells(1, 1, 1, 3);
  guide.getRow(3).values = ['Column Name', 'Required', 'Format / Example'];
  guide.getRow(3).font = { bold: true, color: { argb: 'FFFFFFFF' } };
  guide.getRow(3).eachCell((cell) => {
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argbPrimary } };
  });
  schema.columns.forEach((col, idx) => {
    guide.getRow(4 + idx).values = [col.label, col.required ? 'YES' : 'Optional', col.note];
  });
  guide.getColumn(1).width = 22;
  guide.getColumn(2).width = 14;
  guide.getColumn(3).width = 40;

  const buffer = await workbook.xlsx.writeBuffer();
  triggerDownload(buffer, schema.filename);
}

/**
 * Parses uploaded .xlsx file against stock or issues schema
 */
export async function parseExcelImport(file, mode = 'stock') {
  const schema = IMPORT_SCHEMAS[mode] || IMPORT_SCHEMAS.stock;
  const buffer = await file.arrayBuffer();
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(buffer);

  const sheet = workbook.worksheets[0];
  if (!sheet || sheet.rowCount < 2) {
    throw new Error('The uploaded Excel file is empty or missing data rows.');
  }

  // Map normalized header name -> column index
  const headerMap = new Map();
  const headerRow = sheet.getRow(1);
  headerRow.eachCell((cell, colNumber) => {
    headerMap.set(normalizeHeader(cellToString(cell.value)), colNumber);
  });

  // Alias support so slight user naming variations still work smoothly
  const ALIASES = {
    commonItem: ['commonitem', 'commonuniformitem', 'item', 'group'],
    uniformType: ['uniformtype', 'uniform', 'type', 'uniformname'],
    size: ['size', 'sizelabel'],
    availableStock: ['availablestock', 'stock', 'available', 'qty', 'quantity', 'count'],
    minStock: ['minstock', 'minimumstock', 'minlevel', 'min'],
    purchasePrice: ['unitprice', 'price', 'purchaseprice', 'rate'],
    date: ['date', 'issuedate'],
    name: ['name', 'employeename', 'traineename', 'fullname'],
    employeeId: ['id', 'employeeid', 'traineeid', 'empid'],
    category: ['category', 'department', 'group'],
    quantity: ['quantity', 'qty', 'count'],
    remarks: ['remarks', 'remark', 'notes', 'note'],
  };

  const resolvedCols = {};
  for (const col of schema.columns) {
    const candidates = [normalizeHeader(col.label), ...(ALIASES[col.key] || [])];
    for (const key of candidates) {
      if (headerMap.has(key)) {
        resolvedCols[col.key] = headerMap.get(key);
        break;
      }
    }
    if (col.required && !resolvedCols[col.key]) {
      throw new Error(`Missing required column "${col.label}". Please download and use the sample template.`);
    }
  }

  const validRows = [];
  const errorRows = [];

  for (let rIdx = 2; rIdx <= sheet.rowCount; rIdx++) {
    const row = sheet.getRow(rIdx);
    // Skip completely empty rows
    const hasAny = schema.columns.some((col) => {
      const ci = resolvedCols[col.key];
      return ci && cellToString(row.getCell(ci).value) !== '';
    });
    if (!hasAny) continue;

    const getVal = (key) => (resolvedCols[key] ? row.getCell(resolvedCols[key]).value : '');
    const getStr = (key) => cellToString(getVal(key));

    if (mode === 'stock') {
      const commonItem = getStr('commonItem');
      const uniformType = getStr('uniformType');
      const size = getStr('size');
      const availRaw = getStr('availableStock');
      const minRaw = getStr('minStock');
      const priceRaw = getStr('purchasePrice');

      const availNum = Number(availRaw);
      const minNum = minRaw === '' ? 10 : Number(minRaw);
      const priceNum = priceRaw === '' ? 0 : Number(priceRaw);

      if (!commonItem || !uniformType || !size) {
        errorRows.push({ rowNumber: rIdx, reason: 'Common Item, Uniform Type, and Size are required.' });
        continue;
      }
      if (availRaw === '' || !Number.isFinite(availNum) || availNum < 0) {
        errorRows.push({ rowNumber: rIdx, reason: `Invalid Available Stock "${availRaw}". Must be ≥ 0.` });
        continue;
      }
      validRows.push({
        rowNumber: rIdx,
        commonItem,
        uniformType,
        size,
        availableStock: Math.floor(availNum),
        minStock: Number.isFinite(minNum) && minNum >= 0 ? Math.floor(minNum) : 10,
        purchasePrice: Number.isFinite(priceNum) && priceNum >= 0 ? priceNum : 0,
      });
    } else {
      const dateStr = parseDateValue(getVal('date'));
      const name = getStr('name');
      const employeeId = getStr('employeeId');
      const category = getStr('category');
      const commonItem = getStr('commonItem');
      const uniformType = getStr('uniformType');
      const size = getStr('size');
      const qtyRaw = getStr('quantity');
      const remarks = getStr('remarks');
      const qtyNum = Number(qtyRaw);

      if (!dateStr) {
        errorRows.push({ rowNumber: rIdx, reason: `Invalid Date "${getStr('date')}". Use YYYY-MM-DD.` });
        continue;
      }
      if (!name || !category || !commonItem || !uniformType || !size) {
        errorRows.push({ rowNumber: rIdx, reason: 'Name, Category, Common Item, Uniform Type, and Size are required.' });
        continue;
      }
      if (!Number.isFinite(qtyNum) || qtyNum <= 0) {
        errorRows.push({ rowNumber: rIdx, reason: `Invalid Quantity "${qtyRaw}". Must be ≥ 1.` });
        continue;
      }
      validRows.push({
        rowNumber: rIdx,
        date: dateStr,
        name,
        employeeId,
        category,
        commonItem,
        uniformType,
        size,
        quantity: Math.floor(qtyNum),
        remarks,
      });
    }
  }

  return { validRows, errorRows };
}
