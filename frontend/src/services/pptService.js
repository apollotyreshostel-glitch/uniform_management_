import PptxGenJS from 'pptxgenjs';

/* -------------------------------------------------------------------------- */
/* SAFE LAYOUT CONSTANTS (16:9 — 10.0" x 5.625")                              */
/* -------------------------------------------------------------------------- */
const PAGE_W = 10.0;
const MARGIN_X = 0.45;
const CONTENT_W = PAGE_W - MARGIN_X * 2; // 9.10"
const CONTENT_TOP = 1.02;
const CONTENT_BOTTOM = 4.94;
const MAX_CONTENT_H = CONTENT_BOTTOM - CONTENT_TOP; // 3.92"
const FOOTER_LINE_Y = 5.10;
const FOOTER_TEXT_Y = 5.18;

function cleanColor(hex, fallback = '6D28D9') {
  if (!hex) return fallback;
  return String(hex).replace('#', '').toUpperCase().padEnd(6, '0').slice(0, 6);
}

function truncateText(text, maxLen = 22) {
  const s = String(text ?? '').trim();
  if (s.length <= maxLen) return s;
  return `${s.slice(0, Math.max(1, maxLen - 1))}…`;
}

function getCellText(cell) {
  if (cell === null || cell === undefined) return '';
  if (typeof cell === 'object' && cell.text !== undefined) return String(cell.text);
  return String(cell);
}

/**
 * Estimates the vertical height (inches) needed for a table row based on
 * explicit column widths, font size, explicit newlines, and text wrapping.
 */
function estimateRowHeight(row, colW, fontSize = 8.5, minH = 0.30, padY = 0.11) {
  const lineH = (fontSize / 72) * 1.38;
  let maxLines = 1;

  for (let i = 0; i < row.length; i += 1) {
    const text = getCellText(row[i]);
    const widthIn = Math.max(0.45, (colW[i] || 1) - 0.12);
    // Conservative chars-per-inch estimate for Calibri proportional font
    const charsPerLine = Math.max(6, Math.floor((widthIn * 72) / (fontSize * 0.56)));
    const paragraphs = text.split('\n');
    let lines = 0;
    for (let p = 0; p < paragraphs.length; p += 1) {
      lines += Math.max(1, Math.ceil(paragraphs[p].length / charsPerLine));
    }
    if (lines > maxLines) maxLines = lines;
  }

  return Math.max(minH, maxLines * lineH + padY);
}

/**
 * Splits body rows into pages guaranteed to fit vertically within maxHeightIn.
 */
function paginateRows(rows, colW, { fontSize = 8.5, headerH = 0.34, maxHeight = MAX_CONTENT_H, minRowH = 0.30, padY = 0.11 } = {}) {
  if (!rows || rows.length === 0) return [[]];
  const usableH = Math.max(0.9, maxHeight - headerH - 0.08);
  const pages = [];
  let current = [];
  let usedH = 0;

  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i];
    const h = estimateRowHeight(row, colW, fontSize, minRowH, padY);
    if (current.length > 0 && usedH + h > usableH) {
      pages.push(current);
      current = [row];
      usedH = h;
    } else {
      current.push(row);
      usedH += h;
    }
  }
  if (current.length > 0) pages.push(current);
  return pages;
}

/**
 * Applies soft zebra striping to body cells without clobbering existing options.
 */
function applyZebra(rows, evenFill = 'F8FAFC') {
  return rows.map((row, rIdx) =>
    row.map((cell) => {
      const fillObj = rIdx % 2 === 1 ? { color: evenFill } : { color: 'FFFFFF' };
      if (cell && typeof cell === 'object' && cell.text !== undefined) {
        return {
          ...cell,
          options: {
            fill: fillObj,
            ...(cell.options || {}),
          },
        };
      }
      return {
        text: String(cell ?? ''),
        options: { fill: fillObj },
      };
    })
  );
}

function addSlideHeader(slide, title, subtitle, primary, darkText = '1E1B4B', reserveRightW = 0) {
  const textW = CONTENT_W - reserveRightW;
  slide.addShape('rect', { x: 0, y: 0, w: PAGE_W, h: 0.08, fill: { color: primary } });
  slide.addText(truncateText(title, reserveRightW > 0 ? 44 : 62), {
    x: MARGIN_X,
    y: 0.16,
    w: textW,
    h: 0.38,
    fontSize: 18,
    bold: true,
    color: darkText,
    fontFace: 'Calibri',
    valign: 'middle',
    autoFit: false,
  });
  if (subtitle) {
    slide.addText(truncateText(subtitle, reserveRightW > 0 ? 74 : 108), {
      x: MARGIN_X,
      y: 0.54,
      w: textW,
      h: 0.25,
      fontSize: 9.5,
      color: '64748B',
      fontFace: 'Calibri',
      valign: 'middle',
    });
  }
  slide.addShape('line', {
    x: MARGIN_X,
    y: 0.86,
    w: CONTENT_W,
    h: 0,
    line: { color: 'E2E8F0', width: 1 },
  });
}

function stampFooters(footerEntries, appName, totalSlides) {
  const dateStr = new Date().toLocaleDateString('en-IN');
  footerEntries.forEach(({ slide, slideNum, dark = false }) => {
    const lineColor = dark ? '312E81' : 'E2E8F0';
    const textColor = dark ? '94A3B8' : '64748B';
    slide.addShape('line', {
      x: MARGIN_X,
      y: FOOTER_LINE_Y,
      w: CONTENT_W,
      h: 0,
      line: { color: lineColor, width: 0.75 },
    });
    slide.addText(`${appName}  |  Generated ${dateStr}`, {
      x: MARGIN_X,
      y: FOOTER_TEXT_Y,
      w: 6.2,
      h: 0.24,
      fontSize: 8,
      color: textColor,
      fontFace: 'Calibri',
    });
    slide.addText(`Slide ${slideNum} of ${totalSlides}`, {
      x: 7.45,
      y: FOOTER_TEXT_Y,
      w: 2.1,
      h: 0.24,
      fontSize: 8,
      color: textColor,
      align: 'right',
      fontFace: 'Calibri',
    });
  });
}

function addStyledTable(slide, headerRow, bodyRows, { x = MARGIN_X, y = CONTENT_TOP, colW, fontSize = 8.5, headerH = 0.34, minRowH = 0.30, padY = 0.11, borderColor = 'CBD5E1' }) {
  const totalW = colW.reduce((s, w) => s + w, 0);
  const rowHeights = [
    headerH,
    ...bodyRows.map((row) => estimateRowHeight(row, colW, fontSize, minRowH, padY)),
  ];

  slide.addTable([headerRow, ...applyZebra(bodyRows)], {
    x,
    y,
    w: totalW,
    colW,
    rowH: rowHeights,
    fontSize,
    fontFace: 'Calibri',
    color: '1E293B',
    border: { pt: 0.5, color: borderColor },
    valign: 'middle',
    margin: [3, 5, 3, 5],
    autoPage: false,
  });
}

/* -------------------------------------------------------------------------- */
/* 1. MAIN EXECUTIVE DASHBOARD PPT EXPORT                                     */
/* -------------------------------------------------------------------------- */
export async function exportDashboardToPPT({
  appName = 'UniformVault',
  primaryColor = '#7C3AED',
  secondaryColor = '#A78BFA',
  currencySymbol = '₹',
  filterSummary = 'All Categories | All Time',
  kpis = {},
  categoryStockData = [],
  uniformIssueData = [],
  monthlyTrendData = [],
  arrivalSummaryRows = [],
  lowStockRows = [],
  valuationRows = [],
}) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = appName;
  pptx.title = `${appName} — Executive Uniform Store Report`;

  const PRIMARY = cleanColor(primaryColor, '6D28D9');
  const SECONDARY = cleanColor(secondaryColor, '8B5CF6');
  const SOFT_BG = 'F5F3FF';
  const DARK = '1E1B4B';
  const fmtMoney = (n) => `${currencySymbol}${Number(n || 0).toLocaleString('en-IN')}`;
  const fmtNum = (n) => Number(n || 0).toLocaleString('en-IN');

  const footers = [];
  const trackSlide = (slide, dark = false) => {
    footers.push({ slide, slideNum: footers.length + 1, dark });
  };

  // Slide 1: Cover
  const s1 = pptx.addSlide();
  s1.background = { color: DARK };
  s1.addShape('rect', { x: 7.6, y: -0.5, w: 3.4, h: 6.7, fill: { color: PRIMARY }, rotate: 12 });
  s1.addShape('rect', { x: 0.55, y: 1.55, w: 1.1, h: 0.08, fill: { color: SECONDARY } });
  s1.addText(appName.toUpperCase(), {
    x: 0.55, y: 1.05, w: 6.4, h: 0.4, fontSize: 12.5, bold: true, color: SECONDARY, charSpacing: 3, fontFace: 'Calibri',
  });
  s1.addText('Uniform Store\nInventory & Analytics', {
    x: 0.55, y: 1.78, w: 6.7, h: 1.55, fontSize: 36, bold: true, color: 'FFFFFF', fontFace: 'Calibri',
  });
  s1.addText(`Active Filters: ${truncateText(filterSummary, 72)}`, {
    x: 0.55, y: 3.58, w: 6.5, h: 0.35, fontSize: 11.5, color: 'DDD6FE', fontFace: 'Calibri',
  });
  s1.addText(`Generated on ${new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' })}`, {
    x: 0.55, y: 3.96, w: 6.5, h: 0.32, fontSize: 10.5, color: '94A3B8', fontFace: 'Calibri',
  });
  trackSlide(s1, true);

  // Slide 2: Executive KPIs (strict 4x2 grid inside safe content zone)
  const s2 = pptx.addSlide();
  addSlideHeader(s2, 'Inventory Executive Summary', `Snapshot based on: ${filterSummary}`, PRIMARY);
  const kpiCards = [
    ['Total Categories', fmtNum(kpis.totalCategories), 'Active departments'],
    ['Uniform Types', fmtNum(kpis.totalUniformTypes), 'Configured types'],
    ['Available Stock', fmtNum(kpis.totalAvailableStock), 'Ready-to-issue units'],
    ['Uniforms Issued', fmtNum(kpis.totalIssued), 'Issued in range'],
    ['Stock Arrived', fmtNum(kpis.totalArrived), 'Received in range'],
    ['Low Stock Alerts', fmtNum(kpis.lowStockCount), 'At or below minimum'],
    ['Pending Reqs', fmtNum(kpis.pendingRequirements), 'Units to replenish'],
    ['Total Stock Value', fmtMoney(kpis.totalStockValue), 'At purchase price'],
  ];
  const cardW = 2.13;
  const cardH = 1.62;
  const gapX = 0.193;
  const gapY = 0.30;
  kpiCards.forEach((card, i) => {
    const col = i % 4;
    const row = Math.floor(i / 4);
    const x = MARGIN_X + col * (cardW + gapX);
    const y = 1.18 + row * (cardH + gapY);
    const isHighlight = i === 7;
    s2.addShape('roundRect', {
      x,
      y,
      w: cardW,
      h: cardH,
      rectRadius: 0.1,
      fill: { color: isHighlight ? PRIMARY : SOFT_BG },
      line: { color: isHighlight ? PRIMARY : 'DDD6FE', width: 1 },
    });
    s2.addText(card[0], {
      x: x + 0.15, y: y + 0.18, w: cardW - 0.30, h: 0.28, fontSize: 10, bold: true, color: isHighlight ? 'EDE9FE' : '64748B', fontFace: 'Calibri',
    });
    s2.addText(card[1], {
      x: x + 0.15, y: y + 0.56, w: cardW - 0.30, h: 0.50, fontSize: isHighlight && card[1].length > 9 ? 17 : 21, bold: true, color: isHighlight ? 'FFFFFF' : DARK, fontFace: 'Calibri', valign: 'middle',
    });
    s2.addText(card[2], {
      x: x + 0.15, y: y + 1.16, w: cardW - 0.30, h: 0.28, fontSize: 9, color: isHighlight ? 'DDD6FE' : '64748B', fontFace: 'Calibri',
    });
  });
  trackSlide(s2);

  // Slide 3: Category-Wise Stock Distribution (non-overlapping chart + side table)
  const s3 = pptx.addSlide();
  addSlideHeader(s3, 'Category-Wise Stock Distribution', 'Issued vs available pool volume by category', PRIMARY);
  if (categoryStockData.length > 0) {
    const chartCats = categoryStockData.slice(0, 8);
    s3.addChart(
      pptx.ChartType.bar,
      [
        { name: 'Issued Stock', labels: chartCats.map((d) => truncateText(d.name, 14)), values: chartCats.map((d) => d.issued || 0) },
        { name: 'Available Pool', labels: chartCats.map((d) => truncateText(d.name, 14)), values: chartCats.map((d) => d.available || 0) },
      ],
      {
        x: MARGIN_X,
        y: 1.08,
        w: 4.95,
        h: 3.75,
        barDir: 'col',
        chartColors: [PRIMARY, SECONDARY],
        showLegend: true,
        legendPos: 'b',
        legendFontSize: 9,
        catAxisLabelFontSize: 8.5,
        valAxisLabelFontSize: 8.5,
        valAxisLabelColor: '64748B',
        catAxisLabelColor: '334155',
      }
    );
    const catColW = [2.05, 0.90, 0.95];
    const catHeader = [
      { text: 'Category', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
      { text: 'Issued', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'right' } },
      { text: 'Avail Pool', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'right' } },
    ];
    const catRows = categoryStockData.slice(0, 10).map((d) => [
      truncateText(d.name, 22),
      { text: fmtNum(d.issued), options: { align: 'right' } },
      { text: fmtNum(d.available), options: { align: 'right' } },
    ]);
    addStyledTable(s3, catHeader, catRows, {
      x: 5.65,
      y: 1.08,
      colW: catColW,
      fontSize: 8.5,
      headerH: 0.34,
      minRowH: 0.28,
      padY: 0.08,
    });
  } else {
    s3.addText('No category stock data available for the selected filters.', {
      x: MARGIN_X, y: 2.6, w: CONTENT_W, h: 0.4, fontSize: 12, color: '94A3B8', align: 'center', fontFace: 'Calibri',
    });
  }
  trackSlide(s3);

  // Slide 4: Uniform-Wise Issue Statistics
  const s4 = pptx.addSlide();
  addSlideHeader(s4, 'Uniform-Wise Issue Statistics', 'Top uniform types ranked by issued quantity', PRIMARY);
  if (uniformIssueData.length > 0) {
    const topUni = [...uniformIssueData]
      .sort((a, b) => (b.issued || 0) - (a.issued || 0))
      .slice(0, 12);
    s4.addChart(
      pptx.ChartType.bar,
      [{ name: 'Issued', labels: topUni.map((d) => truncateText(d.name, 20)), values: topUni.map((d) => d.issued || 0) }],
      {
        x: MARGIN_X,
        y: 1.08,
        w: CONTENT_W,
        h: 3.76,
        barDir: 'bar',
        chartColors: [PRIMARY],
        showLegend: false,
        showValue: true,
        dataLabelFontSize: 8.5,
        catAxisLabelFontSize: 8.5,
        valAxisLabelFontSize: 8.5,
        catAxisLabelColor: '334155',
        valAxisLabelColor: '64748B',
      }
    );
  } else {
    s4.addText('No uniform issue records available for the selected filters.', {
      x: MARGIN_X, y: 2.6, w: CONTENT_W, h: 0.4, fontSize: 12, color: '94A3B8', align: 'center', fontFace: 'Calibri',
    });
  }
  trackSlide(s4);

  // Slide 5: Monthly Trend
  const s5 = pptx.addSlide();
  addSlideHeader(s5, 'Monthly Issue & Arrival Trends', 'Rolling comparison of inflows and issues', PRIMARY);
  if (monthlyTrendData.length > 0) {
    s5.addChart(
      pptx.ChartType.line,
      [
        { name: 'Issued Qty', labels: monthlyTrendData.map((d) => truncateText(d.month, 10)), values: monthlyTrendData.map((d) => d.issued || 0) },
        { name: 'Arrived Qty', labels: monthlyTrendData.map((d) => truncateText(d.month, 10)), values: monthlyTrendData.map((d) => d.arrived || 0) },
      ],
      {
        x: MARGIN_X,
        y: 1.08,
        w: CONTENT_W,
        h: 3.76,
        chartColors: [PRIMARY, '10B981'],
        lineSize: 2.5,
        showLegend: true,
        legendPos: 'b',
        legendFontSize: 9.5,
        catAxisLabelFontSize: 8.5,
        valAxisLabelFontSize: 8.5,
        catAxisLabelColor: '334155',
        valAxisLabelColor: '64748B',
      }
    );
  } else {
    s5.addText('No monthly trend data available yet.', {
      x: MARGIN_X, y: 2.6, w: CONTENT_W, h: 0.4, fontSize: 12, color: '94A3B8', align: 'center', fontFace: 'Calibri',
    });
  }
  trackSlide(s5);

  // Slide 6+: Arrivals (paginated cleanly)
  const arrColW = [1.20, 0.95, 1.35, 2.05, 0.70, 0.85, 2.00]; // sums to 9.10
  const arrHeader = [
    { text: 'Ref No', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
    { text: 'Date', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
    { text: 'Common Item', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
    { text: 'Uniform Type', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
    { text: 'Size', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'center' } },
    { text: 'Qty', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'right' } },
    { text: 'Received By', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
  ];
  const arrAllRows = (arrivalSummaryRows || []).length
    ? arrivalSummaryRows.map((r) => [
        truncateText(r.refNo || '—', 14),
        truncateText(r.date || '—', 12),
        truncateText(r.commonItemName || '—', 18),
        truncateText(r.uniformTypeName || r.uniformName || '—', 28),
        { text: String(r.sizeLabel || '—'), options: { align: 'center' } },
        { text: fmtNum(r.quantity), options: { align: 'right', bold: true } },
        truncateText(r.receivedBy || '—', 24),
      ])
    : [['No arrivals in selected period', '', '', '', '', '', '']];
  const arrPages = paginateRows(arrAllRows, arrColW, { fontSize: 8.5, headerH: 0.34, minRowH: 0.29 });
  arrPages.forEach((pageRows, idx) => {
    const slide = pptx.addSlide();
    const part = arrPages.length > 1 ? ` (${idx + 1}/${arrPages.length})` : '';
    addSlideHeader(slide, `Stock Arrival Summary${part}`, `Deliveries matching active filters — ${arrivalSummaryRows.length} total records`, PRIMARY);
    addStyledTable(slide, arrHeader, pageRows, { colW: arrColW, fontSize: 8.5, headerH: 0.34, minRowH: 0.29 });
    trackSlide(slide);
  });

  // Slide 7+: Low Stock Alerts (paginated cleanly)
  const lowColW = [1.65, 2.55, 1.00, 1.30, 1.30, 1.30]; // sums to 9.10
  const lowHeader = [
    { text: 'Common Item', options: { bold: true, fill: { color: 'BE123C' }, color: 'FFFFFF' } },
    { text: 'Uniform Type', options: { bold: true, fill: { color: 'BE123C' }, color: 'FFFFFF' } },
    { text: 'Size', options: { bold: true, fill: { color: 'BE123C' }, color: 'FFFFFF', align: 'center' } },
    { text: 'Available', options: { bold: true, fill: { color: 'BE123C' }, color: 'FFFFFF', align: 'right' } },
    { text: 'Min Stock', options: { bold: true, fill: { color: 'BE123C' }, color: 'FFFFFF', align: 'right' } },
    { text: 'Shortfall', options: { bold: true, fill: { color: 'BE123C' }, color: 'FFFFFF', align: 'right' } },
  ];
  const lowAllRows = (lowStockRows || []).length
    ? lowStockRows.map((r) => [
        truncateText(r.commonItemName || '—', 22),
        truncateText(r.uniformTypeName || r.uniformName || '—', 32),
        { text: String(r.sizeLabel || '—'), options: { align: 'center' } },
        { text: fmtNum(r.availableStock), options: { align: 'right', color: 'BE123C', bold: true } },
        { text: fmtNum(r.minStock), options: { align: 'right' } },
        { text: fmtNum(Math.max(0, (r.minStock || 0) - (r.availableStock || 0) + 1)), options: { align: 'right', bold: true } },
      ])
    : [['All items are adequately stocked', '', '', '', '', '']];
  const lowPages = paginateRows(lowAllRows, lowColW, { fontSize: 8.5, headerH: 0.34, minRowH: 0.29 });
  lowPages.forEach((pageRows, idx) => {
    const slide = pptx.addSlide();
    const part = lowPages.length > 1 ? ` (${idx + 1}/${lowPages.length})` : '';
    addSlideHeader(slide, `Low Stock Alert Report${part}`, 'Uniform types and sizes at or below minimum threshold', 'E11D48');
    addStyledTable(slide, lowHeader, pageRows, { colW: lowColW, fontSize: 8.5, headerH: 0.34, minRowH: 0.29 });
    trackSlide(slide);
  });

  // Slide 8+: Valuation (paginated cleanly)
  const valColW = [3.70, 1.70, 1.60, 2.10]; // sums to 9.10
  const valHeader = [
    { text: 'Uniform Type', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
    { text: 'Unit Price', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'right' } },
    { text: 'Available Qty', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'right' } },
    { text: 'Total Value', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'right' } },
  ];
  const valAllRows = (valuationRows || []).length
    ? valuationRows.map((r) => [
        truncateText(r.name || '—', 44),
        { text: fmtMoney(r.unitPrice), options: { align: 'right' } },
        { text: fmtNum(r.available), options: { align: 'right' } },
        { text: fmtMoney(r.value), options: { align: 'right', bold: true } },
      ])
    : [['No valuation data available', '', '', '']];
  const valPages = paginateRows(valAllRows, valColW, { fontSize: 8.5, headerH: 0.34, minRowH: 0.29 });
  valPages.forEach((pageRows, idx) => {
    const slide = pptx.addSlide();
    const part = valPages.length > 1 ? ` (${idx + 1}/${valPages.length})` : '';
    addSlideHeader(slide, `Stock Valuation by Uniform Type${part}`, `Total Inventory Value: ${fmtMoney(kpis.totalStockValue)}`, PRIMARY);
    addStyledTable(slide, valHeader, pageRows, { colW: valColW, fontSize: 8.5, headerH: 0.34, minRowH: 0.29 });
    trackSlide(slide);
  });

  // Final Summary Slide
  const sEnd = pptx.addSlide();
  sEnd.background = { color: DARK };
  sEnd.addShape('rect', { x: 0, y: 0, w: 0.18, h: 5.625, fill: { color: SECONDARY } });
  sEnd.addText('EXECUTIVE SUMMARY', { x: 0.65, y: 0.85, w: 8, h: 0.35, fontSize: 12, bold: true, color: SECONDARY, charSpacing: 2, fontFace: 'Calibri' });
  sEnd.addText('Key Highlights', { x: 0.65, y: 1.25, w: 8, h: 0.55, fontSize: 28, bold: true, color: 'FFFFFF', fontFace: 'Calibri' });
  const bullets = [
    `Active inventory holds ${fmtNum(kpis.totalAvailableStock)} units valued at ${fmtMoney(kpis.totalStockValue)}.`,
    `${fmtNum(kpis.totalIssued)} uniforms issued and ${fmtNum(kpis.totalArrived)} units received under the selected filter scope.`,
    `${fmtNum(kpis.lowStockCount)} SKU(s) are at or below minimum threshold (${fmtNum(kpis.pendingRequirements)} units suggested for replenishment).`,
  ];
  sEnd.addText(
    bullets.map((b) => ({ text: b, options: { bullet: { code: '25CF', color: SECONDARY }, breakLine: true, paraSpaceAfter: 16 } })),
    { x: 0.65, y: 2.15, w: 8.6, h: 2.45, fontSize: 14.5, color: 'E2E8F0', fontFace: 'Calibri' }
  );
  trackSlide(sEnd, true);

  stampFooters(footers, appName, footers.length);
  await pptx.writeFile({ fileName: `${appName.replace(/\s+/g, '_')}_Dashboard_${new Date().toISOString().slice(0, 10)}.pptx` });
}

/* -------------------------------------------------------------------------- */
/* 2. UNIFORM DASHBOARD PPT (ARRIVED / CURRENT / ISSUED + PER CATEGORY)       */
/*    Strictly paginated so rows & long size lists NEVER overlap footer!      */
/* -------------------------------------------------------------------------- */
export async function exportUniformDashboardPPT({
  appName = 'UniformVault',
  primaryColor = '#7C3AED',
  uniformMatrixRows = [],
  categorySections = [],
}) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = appName;
  pptx.title = `${appName} — Uniform Dashboard Report`;

  const PRIMARY = cleanColor(primaryColor, '6D28D9');
  const EMERALD = '059669';
  const SKY = '0284C7';
  const DARK = '1E1B4B';

  const footers = [];
  const trackSlide = (slide) => {
    footers.push({ slide, slideNum: footers.length + 1, dark: false });
  };

  const buildOverviewSlides = (title, subtitle, accentColor, valueKey, totalField) => {
    const grandTotal = uniformMatrixRows.reduce((s, r) => s + (r[totalField] || 0), 0);
    const colW = [1.45, 1.95, 4.80, 0.90]; // sums to 9.10

    const header = [
      { text: 'Common Item', options: { bold: true, fill: { color: accentColor }, color: 'FFFFFF' } },
      { text: 'Uniform Type', options: { bold: true, fill: { color: accentColor }, color: 'FFFFFF' } },
      { text: 'Size-Wise Breakdown (Size: Qty)', options: { bold: true, fill: { color: accentColor }, color: 'FFFFFF' } },
      { text: 'Total', options: { bold: true, fill: { color: accentColor }, color: 'FFFFFF', align: 'right' } },
    ];

    const allBodyRows = uniformMatrixRows.length
      ? uniformMatrixRows.map((r) => {
          const breakdown = (r.sizes || [])
            .map((sz) => `${sz.label}: ${sz[valueKey] ?? 0}`)
            .join('  ·  ');
          return [
            r.commonItemName || 'Other',
            { text: r.uniformTypeName || '—', options: { bold: true, color: DARK } },
            breakdown || '—',
            { text: String(r[totalField] || 0), options: { bold: true, align: 'right', color: accentColor } },
          ];
        })
      : [['No configured uniform types', '', '', '0']];

    const pages = paginateRows(allBodyRows, colW, {
      fontSize: 8.5,
      headerH: 0.36,
      maxHeight: MAX_CONTENT_H,
      minRowH: 0.34,
      padY: 0.12,
    });

    pages.forEach((pageRows, idx) => {
      const slide = pptx.addSlide();
      const partLabel = pages.length > 1 ? ` (Part ${idx + 1}/${pages.length})` : '';
      addSlideHeader(slide, `${title}${partLabel}`, subtitle, accentColor, DARK, 2.35);

      // Total pill badge safely placed in reserved top-right zone
      slide.addShape('roundRect', {
        x: 7.45,
        y: 0.18,
        w: 2.10,
        h: 0.52,
        rectRadius: 0.08,
        fill: { color: accentColor },
      });
      slide.addText(`TOTAL: ${grandTotal.toLocaleString('en-IN')}`, {
        x: 7.45,
        y: 0.18,
        w: 2.10,
        h: 0.52,
        fontSize: 11,
        bold: true,
        color: 'FFFFFF',
        align: 'center',
        valign: 'middle',
        fontFace: 'Calibri',
      });

      addStyledTable(slide, header, pageRows, {
        colW,
        fontSize: 8.5,
        headerH: 0.36,
        minRowH: 0.34,
        padY: 0.12,
      });
      trackSlide(slide);
    });
  };

  // 3 Main Sections (automatically paginated onto continuation slides if tall!)
  buildOverviewSlides(
    'Arrived Stock Overview',
    'All Common Uniform Items, Uniform Types & Size-Wise Arrived Quantities',
    EMERALD,
    'arrived',
    'totalArrived'
  );
  buildOverviewSlides(
    'Current Stock Overview',
    'All Common Uniform Items, Uniform Types & Size-Wise Available Quantities',
    PRIMARY,
    'current',
    'totalCurrent'
  );
  buildOverviewSlides(
    'Issued Stock Overview',
    'All Common Uniform Items, Uniform Types & Size-Wise Issued Quantities',
    SKY,
    'issued',
    'totalIssued'
  );

  // Dedicated Slide(s) Per Category with KPI Pills + Paginated Table
  categorySections.forEach((cat) => {
    const catArr = (cat.items || []).reduce((s, r) => s + (r.totalArrived || 0), 0);
    const catCur = (cat.items || []).reduce((s, r) => s + (r.totalCurrent || 0), 0);
    const catIss = (cat.items || []).reduce((s, r) => s + (r.totalIssued || 0), 0);

    const colW = [1.80, 2.08, 2.08, 2.08, 1.06]; // sums to 9.10
    const header = [
      { text: 'Uniform Type', options: { bold: true, fill: { color: DARK }, color: 'FFFFFF' } },
      { text: 'Arrived (Size-Wise)', options: { bold: true, fill: { color: EMERALD }, color: 'FFFFFF' } },
      { text: 'Current (Size-Wise)', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
      { text: 'Issued (Size-Wise)', options: { bold: true, fill: { color: SKY }, color: 'FFFFFF' } },
      { text: 'Cur / Iss', options: { bold: true, fill: { color: DARK }, color: 'FFFFFF', align: 'center' } },
    ];

    const bodyRows = (cat.items || []).length
      ? cat.items.map((item) => [
          {
            text: `${item.uniformTypeName}\n(${item.commonItemName || 'Other'})`,
            options: { bold: true, color: DARK },
          },
          (item.sizes || []).map((s) => `${s.label}:${s.arrived}`).join(', ') || '—',
          (item.sizes || []).map((s) => `${s.label}:${s.current}`).join(', ') || '—',
          (item.sizes || []).map((s) => `${s.label}:${s.issued}`).join(', ') || '—',
          { text: `${item.totalCurrent} / ${item.totalIssued}`, options: { bold: true, align: 'center', color: PRIMARY } },
        ])
      : [['No uniform types assigned to this category', '', '', '', '—']];

    // Reserve extra height at top for 3 crisp summary KPI chips (0.48" high + gap)
    const tableTop = 1.56;
    const tableMaxH = CONTENT_BOTTOM - tableTop; // 3.38"
    const pages = paginateRows(bodyRows, colW, {
      fontSize: 8,
      headerH: 0.34,
      maxHeight: tableMaxH,
      minRowH: 0.38,
      padY: 0.12,
    });

    pages.forEach((pageRows, pIdx) => {
      const slide = pptx.addSlide();
      const partLabel = pages.length > 1 ? ` (Part ${pIdx + 1}/${pages.length})` : '';
      addSlideHeader(
        slide,
        `Category: ${cat.categoryName}${partLabel}`,
        `${(cat.items || []).length} Assigned Uniform Type(s) — Size-wise stock breakdown`,
        PRIMARY
      );

      // Compact summary KPI chips above table (never overlaps header or table)
      const chips = [
        { label: 'ARRIVED', val: catArr.toLocaleString('en-IN'), bg: 'ECFDF5', fg: EMERALD, border: 'A7F3D0' },
        { label: 'CURRENT POOL', val: catCur.toLocaleString('en-IN'), bg: 'F5F3FF', fg: PRIMARY, border: 'DDD6FE' },
        { label: 'CATEGORY ISSUED', val: catIss.toLocaleString('en-IN'), bg: 'F0F9FF', fg: SKY, border: 'BAE6FD' },
      ];
      chips.forEach((chip, cIdx) => {
        const cx = MARGIN_X + cIdx * 3.10;
        slide.addShape('roundRect', {
          x: cx,
          y: 0.98,
          w: 2.90,
          h: 0.44,
          rectRadius: 0.07,
          fill: { color: chip.bg },
          line: { color: chip.border, width: 0.75 },
        });
        slide.addText(`${chip.label}:  ${chip.val}`, {
          x: cx + 0.12,
          y: 0.98,
          w: 2.66,
          h: 0.44,
          fontSize: 9.5,
          bold: true,
          color: chip.fg,
          align: 'center',
          valign: 'middle',
          fontFace: 'Calibri',
        });
      });

      addStyledTable(slide, header, pageRows, {
        y: tableTop,
        colW,
        fontSize: 8,
        headerH: 0.34,
        minRowH: 0.38,
        padY: 0.12,
      });
      trackSlide(slide);
    });
  });

  stampFooters(footers, appName, footers.length);
  await pptx.writeFile({ fileName: `${appName.replace(/\s+/g, '_')}_Uniform_Dashboard_${new Date().toISOString().slice(0, 10)}.pptx` });
}

/* -------------------------------------------------------------------------- */
/* 3. PLANS & BUDGET — PAGINATED PROCUREMENT PRESENTATION                     */
/* -------------------------------------------------------------------------- */
export async function exportPlanningPPT({
  appName = 'UniformVault',
  primaryColor = '#7C3AED',
  currencySymbol = '₹',
  scenario,
  headcountRows = [],
  historicalSummary,
  monthlyComparison,
  yearlyComparison,
  forecastRows = [],
  requirementRows = [],
}) {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_16x9';
  pptx.author = appName;
  pptx.title = `${appName} — Procurement & Budget Plan`;

  const PRIMARY = cleanColor(primaryColor, '6D28D9');
  const DARK = '1E1B4B';
  const fmtMoney = (n) => `${currencySymbol}${Number(n || 0).toLocaleString('en-IN')}`;
  const fmtNum = (n) => Number(n || 0).toLocaleString('en-IN');

  const footers = [];
  const trackSlide = (slide, dark = false) => {
    footers.push({ slide, slideNum: footers.length + 1, dark });
  };

  const totals = requirementRows.reduce(
    (acc, r) => ({
      expected: acc.expected + (r.expectedReq || 0),
      existing: acc.existing + (r.existingStock || 0),
      additional: acc.additional + (r.additionalReq || 0),
      safety: acc.safety + (r.safetyStock || 0),
      recommended: acc.recommended + (r.recommendedPurchase || 0),
      cost: acc.cost + (r.totalCost || 0),
    }),
    { expected: 0, existing: 0, additional: 0, safety: 0, recommended: 0, cost: 0 }
  );

  // 1. Cover
  const s1 = pptx.addSlide();
  s1.background = { color: DARK };
  s1.addShape('rect', { x: 0, y: 0, w: 0.2, h: 5.625, fill: { color: PRIMARY } });
  s1.addText('PLANNING & PROCUREMENT REPORT', { x: 0.65, y: 1.0, w: 8, h: 0.35, fontSize: 12, bold: true, color: 'C4B5FD', charSpacing: 2, fontFace: 'Calibri' });
  s1.addText(truncateText(scenario?.name || 'Demand Planning Scenario', 46), { x: 0.65, y: 1.45, w: 8.6, h: 1.1, fontSize: 30, bold: true, color: 'FFFFFF', fontFace: 'Calibri' });
  s1.addText(
    `Financial Year: FY ${scenario?.financialYear || '2026-27'}   |   Safety Stock: ${
      scenario?.safetyStockMode === 'percentage' ? `${scenario.safetyStockValue}%` : `+${scenario?.safetyStockValue || 0} fixed`
    }`,
    { x: 0.65, y: 2.75, w: 8.5, h: 0.35, fontSize: 12.5, color: 'DDD6FE', fontFace: 'Calibri' }
  );
  s1.addText(`Estimated Total Budget: ${fmtMoney(totals.cost)}   |   Recommended Purchase: ${fmtNum(totals.recommended)} units`, {
    x: 0.65, y: 3.35, w: 8.5, h: 0.4, fontSize: 14, bold: true, color: '34D399', fontFace: 'Calibri',
  });
  trackSlide(s1, true);

  // 2. Expected People by Category
  const s2 = pptx.addSlide();
  addSlideHeader(s2, 'Expected New People by Category', 'Planned headcount driving uniform requirements', PRIMARY);
  if (headcountRows.length) {
    const chartH = headcountRows.slice(0, 8);
    s2.addChart(
      pptx.ChartType.bar,
      [{ name: 'Expected People', labels: chartH.map((h) => truncateText(h.categoryName, 14)), values: chartH.map((h) => h.count || 0) }],
      { x: MARGIN_X, y: 1.10, w: 5.20, h: 3.72, chartColors: [PRIMARY], showLegend: false, showValue: true, catAxisLabelFontSize: 8.5, valAxisLabelFontSize: 8.5 }
    );
    addStyledTable(
      s2,
      [
        { text: 'Category', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF' } },
        { text: 'New People', options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: 'right' } },
      ],
      headcountRows.slice(0, 10).map((h) => [
        truncateText(h.categoryName, 24),
        { text: fmtNum(h.count), options: { align: 'right', bold: true } },
      ]),
      { x: 5.90, y: 1.10, colW: [2.45, 1.20], fontSize: 9, headerH: 0.34, minRowH: 0.30 }
    );
  } else {
    s2.addText('No category headcount plan entered yet.', { x: MARGIN_X, y: 2.6, w: CONTENT_W, h: 0.4, fontSize: 12, color: '94A3B8', align: 'center' });
  }
  trackSlide(s2);

  // 3. Historical Issue Analysis
  const s3 = pptx.addSlide();
  addSlideHeader(s3, 'Historical Issue Analysis', 'Actual issued quantities across recorded uniform types', PRIMARY);
  const histByUni = (historicalSummary?.byUniform || []).slice(0, 12);
  if (histByUni.length) {
    s3.addChart(
      pptx.ChartType.bar,
      [{ name: 'Historical Issued', labels: histByUni.map((u) => truncateText(u.name, 20)), values: histByUni.map((u) => u.qty || 0) }],
      { x: MARGIN_X, y: 1.10, w: CONTENT_W, h: 3.74, barDir: 'bar', chartColors: [PRIMARY], showLegend: false, showValue: true, catAxisLabelFontSize: 8.5, valAxisLabelFontSize: 8.5 }
    );
  } else {
    s3.addText('Insufficient historical issue data.', { x: MARGIN_X, y: 2.6, w: CONTENT_W, h: 0.4, fontSize: 12, color: '94A3B8', align: 'center' });
  }
  trackSlide(s3);

  // 4. Monthly & Yearly Comparison
  const s4 = pptx.addSlide();
  addSlideHeader(s4, 'Monthly & Yearly Issue Comparison', 'Period-over-period change in actual uniform consumption', PRIMARY);
  addStyledTable(
    s4,
    ['Comparison Metric', 'Period A', 'Period B', 'Difference', '% Change'].map((t, i) => ({
      text: t, options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: i >= 1 ? 'right' : 'left' },
    })),
    [
      [
        'Monthly Comparison',
        { text: fmtNum(monthlyComparison?.aQty || 0), options: { align: 'right' } },
        { text: fmtNum(monthlyComparison?.bQty || 0), options: { align: 'right' } },
        { text: fmtNum(monthlyComparison?.diff || 0), options: { align: 'right', bold: true } },
        { text: `${monthlyComparison?.pctLabel || '—'}`, options: { align: 'right', bold: true } },
      ],
      [
        'Yearly Comparison',
        { text: fmtNum(yearlyComparison?.aQty || 0), options: { align: 'right' } },
        { text: fmtNum(yearlyComparison?.bQty || 0), options: { align: 'right' } },
        { text: fmtNum(yearlyComparison?.diff || 0), options: { align: 'right', bold: true } },
        { text: `${yearlyComparison?.pctLabel || '—'}`, options: { align: 'right', bold: true } },
      ],
    ],
    { y: 1.45, colW: [2.70, 1.60, 1.60, 1.60, 1.60], fontSize: 10.5, headerH: 0.42, minRowH: 0.52 }
  );
  trackSlide(s4);

  // 5+. Predicted Uniform Requirements (paginated)
  const fColW = [3.10, 1.45, 1.60, 1.40, 1.55];
  const fHeader = ['Uniform Type', 'Avg / Month', 'Pred Next Mo', 'Avg / Year', 'Pred Next Yr'].map((t, i) => ({
    text: t, options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: i >= 1 ? 'right' : 'left' },
  }));
  const fAllRows = forecastRows.length
    ? forecastRows.map((f) => [
        truncateText(f.name, 34),
        { text: String(f.avgMonthly ?? 0), options: { align: 'right' } },
        { text: String(f.predNextMonth ?? 0), options: { align: 'right', bold: true } },
        { text: String(f.avgYearly ?? 0), options: { align: 'right' } },
        { text: String(f.predNextYear ?? 0), options: { align: 'right', bold: true } },
      ])
    : [['Insufficient historical data for forecast', '—', '—', '—', '—']];
  paginateRows(fAllRows, fColW, { fontSize: 8.5, headerH: 0.34, minRowH: 0.30 }).forEach((pageRows, idx, arr) => {
    const slide = pptx.addSlide();
    addSlideHeader(slide, `Predicted Uniform Requirements${arr.length > 1 ? ` (${idx + 1}/${arr.length})` : ''}`, 'Statistical demand forecast based on historical issues', PRIMARY);
    addStyledTable(slide, fHeader, pageRows, { colW: fColW, fontSize: 8.5, headerH: 0.34, minRowH: 0.30 });
    trackSlide(slide);
  });

  // 6. Existing Stock Analysis Chart
  const s6 = pptx.addSlide();
  addSlideHeader(s6, 'Existing Stock Analysis', 'Expected demand vs currently available stock', PRIMARY);
  const topReq = requirementRows.slice(0, 10);
  if (topReq.length) {
    s6.addChart(
      pptx.ChartType.bar,
      [
        { name: 'Expected Requirement', labels: topReq.map((r) => truncateText(r.uniformTypeName, 14)), values: topReq.map((r) => r.expectedReq || 0) },
        { name: 'Existing Stock', labels: topReq.map((r) => truncateText(r.uniformTypeName, 14)), values: topReq.map((r) => r.existingStock || 0) },
      ],
      { x: MARGIN_X, y: 1.10, w: CONTENT_W, h: 3.74, chartColors: [PRIMARY, '10B981'], showLegend: true, legendPos: 'b', catAxisLabelFontSize: 8.5, valAxisLabelFontSize: 8.5 }
    );
  }
  trackSlide(s6);

  // 7+. Additional Purchase Requirements (paginated)
  const rColW = [3.10, 1.50, 1.50, 1.50, 1.50];
  const rHeader = ['Uniform Type', 'Expected', 'Existing', 'Additional', 'Recommended'].map((t, i) => ({
    text: t, options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: i >= 1 ? 'right' : 'left' },
  }));
  const rAllRows = requirementRows.length
    ? requirementRows.map((r) => [
        truncateText(r.uniformTypeName, 34),
        { text: fmtNum(r.expectedReq), options: { align: 'right' } },
        { text: fmtNum(r.existingStock), options: { align: 'right' } },
        { text: fmtNum(r.additionalReq), options: { align: 'right', bold: true } },
        { text: fmtNum(r.recommendedPurchase), options: { align: 'right', bold: true, color: 'B45309' } },
      ])
    : [['No requirement rows calculated', '—', '—', '—', '—']];
  paginateRows(rAllRows, rColW, { fontSize: 8.5, headerH: 0.34, minRowH: 0.30 }).forEach((pageRows, idx, arr) => {
    const slide = pptx.addSlide();
    addSlideHeader(slide, `Additional Purchase Requirements${arr.length > 1 ? ` (${idx + 1}/${arr.length})` : ''}`, 'Net shortfall after deducting existing store inventory', PRIMARY);
    addStyledTable(slide, rHeader, pageRows, { colW: rColW, fontSize: 8.5, headerH: 0.34, minRowH: 0.30 });
    trackSlide(slide);
  });

  // 8+. Safety Stock Recommendations (paginated)
  const sfColW = [3.50, 1.80, 1.80, 2.00];
  const sfHeader = ['Uniform Type', 'Additional Req', 'Safety Buffer', 'Recommended Purchase'].map((t, i) => ({
    text: t, options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: i >= 1 ? 'right' : 'left' },
  }));
  const sfAllRows = requirementRows.length
    ? requirementRows.map((r) => [
        truncateText(r.uniformTypeName, 38),
        { text: fmtNum(r.additionalReq), options: { align: 'right' } },
        { text: fmtNum(r.safetyStock), options: { align: 'right', bold: true, color: PRIMARY } },
        { text: fmtNum(r.recommendedPurchase), options: { align: 'right', bold: true } },
      ])
    : [['No safety stock rows calculated', '—', '—', '—']];
  paginateRows(sfAllRows, sfColW, { fontSize: 8.5, headerH: 0.34, minRowH: 0.30 }).forEach((pageRows, idx, arr) => {
    const slide = pptx.addSlide();
    addSlideHeader(
      slide,
      `Safety Stock Recommendations${arr.length > 1 ? ` (${idx + 1}/${arr.length})` : ''}`,
      `Rule: ${scenario?.safetyStockMode === 'percentage' ? `${scenario.safetyStockValue}% of requirement` : `Fixed +${scenario?.safetyStockValue || 0} units per uniform type`}`,
      PRIMARY
    );
    addStyledTable(slide, sfHeader, pageRows, { colW: sfColW, fontSize: 8.5, headerH: 0.34, minRowH: 0.30 });
    trackSlide(slide);
  });

  // 9+. Estimated Purchase Budget (paginated)
  const bColW = [3.50, 1.60, 1.80, 2.20];
  const bHeader = ['Uniform Type', 'Rec. Qty', 'Unit Price', 'Estimated Cost'].map((t, i) => ({
    text: t, options: { bold: true, fill: { color: PRIMARY }, color: 'FFFFFF', align: i >= 1 ? 'right' : 'left' },
  }));
  const bAllRows = requirementRows.length
    ? requirementRows.map((r) => [
        truncateText(r.uniformTypeName, 38),
        { text: fmtNum(r.recommendedPurchase), options: { align: 'right' } },
        { text: fmtMoney(r.unitPrice), options: { align: 'right' } },
        { text: fmtMoney(r.totalCost), options: { align: 'right', bold: true } },
      ])
    : [['No budget rows calculated', '—', '—', '—']];
  paginateRows(bAllRows, bColW, { fontSize: 8.5, headerH: 0.34, minRowH: 0.30 }).forEach((pageRows, idx, arr) => {
    const slide = pptx.addSlide();
    addSlideHeader(slide, `Estimated Purchase Budget${arr.length > 1 ? ` (${idx + 1}/${arr.length})` : ''}`, `Total Projected Budget: ${fmtMoney(totals.cost)}`, PRIMARY);
    addStyledTable(slide, bHeader, pageRows, { colW: bColW, fontSize: 8.5, headerH: 0.34, minRowH: 0.30 });
    trackSlide(slide);
  });

  // 10. Final Summary
  const sEnd = pptx.addSlide();
  sEnd.background = { color: DARK };
  sEnd.addShape('rect', { x: 0, y: 0, w: 0.2, h: 5.625, fill: { color: '10B981' } });
  sEnd.addText('FINAL PROCUREMENT SUMMARY', { x: 0.65, y: 0.85, w: 8, h: 0.35, fontSize: 12, bold: true, color: '34D399', charSpacing: 2, fontFace: 'Calibri' });
  sEnd.addText(truncateText(scenario?.name || 'Budget Summary', 42), { x: 0.65, y: 1.25, w: 8.5, h: 0.6, fontSize: 28, bold: true, color: 'FFFFFF', fontFace: 'Calibri' });
  const bullets = [
    `Total Expected Uniform Requirement: ${fmtNum(totals.expected)} units.`,
    `Existing Store Stock Offset: ${fmtNum(totals.existing)} units.`,
    `Net Additional Requirement: ${fmtNum(totals.additional)} units + ${fmtNum(totals.safety)} safety buffer.`,
    `Recommended Total Purchase Order: ${fmtNum(totals.recommended)} units.`,
    `Estimated Procurement Budget: ${fmtMoney(totals.cost)}.`,
  ];
  sEnd.addText(
    bullets.map((b) => ({ text: b, options: { bullet: { code: '25CF', color: '34D399' }, breakLine: true, paraSpaceAfter: 12 } })),
    { x: 0.65, y: 2.15, w: 8.5, h: 2.6, fontSize: 14.5, color: 'E2E8F0', fontFace: 'Calibri' }
  );
  trackSlide(sEnd, true);

  stampFooters(footers, appName, footers.length);
  await pptx.writeFile({ fileName: `${(scenario?.name || 'Planning_Report').replace(/\s+/g, '_')}_${new Date().toISOString().slice(0, 10)}.pptx` });
}
