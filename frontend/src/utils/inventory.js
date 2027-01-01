// Centralized inventory ledger calculation for Common Item → Uniform Type → Size hierarchy

export function stockSkuKey(uniformTypeId, sizeId) {
  return `${uniformTypeId}__${sizeId}`;
}

/**
 * Normalizes category assignment entries to [{ uniformTypeId, qtyPerPerson }]
 * Supports both v2 object entries and legacy string ID arrays gracefully.
 */
export function normalizeCategoryAssignments(entries) {
  if (!Array.isArray(entries)) return [];
  const seen = new Set();
  const result = [];
  entries.forEach((entry) => {
    if (typeof entry === 'string') {
      if (!seen.has(entry)) {
        seen.add(entry);
        result.push({ uniformTypeId: entry, qtyPerPerson: 1 });
      }
    } else if (entry && entry.uniformTypeId && !seen.has(entry.uniformTypeId)) {
      seen.add(entry.uniformTypeId);
      result.push({
        uniformTypeId: entry.uniformTypeId,
        qtyPerPerson: Math.max(0, Number(entry.qtyPerPerson) || 1),
      });
    }
  });
  return result;
}

/**
 * Computes live stock ledger per (uniformTypeId, sizeId)
 * Global per Common Uniform Item + Uniform Type + Size.
 * Available = openingStock + arrivedStock - issuedStock
 * Manual edits adjust openingStock directly and log separately in manualStockEdits.
 */
export function computeInventoryLedger(state) {
  const {
    commonItems = [],
    uniformTypes = [],
    sizes = [],
    stockOpening = [],
    stockArrivals = [],
    issues = [],
  } = state;

  const commonMap = Object.fromEntries(commonItems.map((c) => [c.id, c]));
  const uniMap = Object.fromEntries(uniformTypes.map((u) => [u.id, u]));
  const sizeMap = Object.fromEntries(sizes.map((s) => [s.id, s]));

  const rowsMap = new Map();

  const ensureRow = (uniformTypeId, sizeId) => {
    const key = stockSkuKey(uniformTypeId, sizeId);
    if (!rowsMap.has(key)) {
      const uni = uniMap[uniformTypeId];
      const common = uni ? commonMap[uni.commonItemId] : null;
      const sz = sizeMap[sizeId];
      rowsMap.set(key, {
        key,
        commonItemId: uni?.commonItemId || '',
        commonItemName: common?.name || 'Other',
        uniformTypeId,
        uniformTypeName: uni?.name || 'Unknown Type',
        uniformName: uni?.name || 'Unknown Type',
        sizeId,
        sizeLabel: sz?.label || 'N/A',
        sizeSort: sz?.sortOrder ?? 999,
        unitPrice: Number(uni?.purchasePrice) || 0,
        openingStock: 0,
        arrivedStock: 0,
        issuedStock: 0,
        availableStock: 0,
        minStock: Number(uni?.minStock ?? 10),
        stockValue: 0,
        isLowStock: false,
        isOutOfStock: false,
        uniformActive: uni?.active !== false,
        commonActive: common?.active !== false,
      });
    }
    return rowsMap.get(key);
  };

  // Seed rows for every configured Uniform Type × Size
  uniformTypes.forEach((uni) => {
    (uni.sizeIds || []).forEach((sId) => {
      if (!sizeMap[sId]) return;
      ensureRow(uni.id, sId);
    });
  });

  // Apply opening balances & minStock overrides
  stockOpening.forEach((rec) => {
    if (!uniMap[rec.uniformTypeId] || !sizeMap[rec.sizeId]) return;
    const row = ensureRow(rec.uniformTypeId, rec.sizeId);
    row.openingStock = Number(rec.openingStock) || 0;
    if (
      rec.minStockOverride !== undefined &&
      rec.minStockOverride !== null &&
      rec.minStockOverride !== ''
    ) {
      row.minStock = Number(rec.minStockOverride);
    }
  });

  // Apply stock arrivals
  stockArrivals.forEach((arr) => {
    if (!uniMap[arr.uniformTypeId] || !sizeMap[arr.sizeId]) return;
    const row = ensureRow(arr.uniformTypeId, arr.sizeId);
    row.arrivedStock += Number(arr.quantity) || 0;
  });

  // Apply issued items (regular & special both deduct from uniformTypeId + sizeId)
  issues.forEach((iss) => {
    (iss.items || []).forEach((item) => {
      if (!uniMap[item.uniformTypeId] || !sizeMap[item.sizeId]) return;
      const row = ensureRow(item.uniformTypeId, item.sizeId);
      row.issuedStock += Number(item.quantity) || 0;
    });
  });

  const ledger = Array.from(rowsMap.values()).map((row) => {
    const rawAvailable = row.openingStock + row.arrivedStock - row.issuedStock;
    const availableStock = Math.max(0, rawAvailable);
    return {
      ...row,
      rawAvailable,
      availableStock,
      stockValue: availableStock * row.unitPrice,
      isOutOfStock: availableStock === 0,
      isLowStock: availableStock <= row.minStock,
    };
  });

  ledger.sort((a, b) => {
    if (a.commonItemName !== b.commonItemName) {
      return a.commonItemName.localeCompare(b.commonItemName);
    }
    if (a.uniformTypeName !== b.uniformTypeName) {
      return a.uniformTypeName.localeCompare(b.uniformTypeName);
    }
    return a.sizeSort - b.sizeSort;
  });

  return ledger;
}

export function getAvailableStockForSku(ledgerMap, uniformTypeId, sizeId) {
  const rec = ledgerMap.get(stockSkuKey(uniformTypeId, sizeId));
  return rec ? rec.availableStock : 0;
}

/* ---------------- DATE-RANGE PRICE HISTORY HELPERS ---------------- */
function subtractOneDayISO(isoDate) {
  const m = String(isoDate || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return isoDate;
  const dt = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) - 1));
  return dt.toISOString().slice(0, 10);
}

function getTodayDateISO() {
  const d = new Date();
  const tzOffset = d.getTimezoneOffset() * 60000;
  return new Date(d.getTime() - tzOffset).toISOString().slice(0, 10);
}

export function sortPriceHistory(entries = []) {
  return [...entries].sort((a, b) =>
    String(a.effectiveFrom || '').localeCompare(String(b.effectiveFrom || ''))
  );
}

export function getCurrentUniformPrice(uniformType, todayStr = getTodayDateISO()) {
  if (!uniformType) return 0;
  const hist = Array.isArray(uniformType.priceHistory) ? uniformType.priceHistory : [];
  if (!hist.length) return Number(uniformType.purchasePrice) || 0;

  // Prefer the rule active today, else the latest open-ended rule, else the latest rule overall
  const coveringToday = hist
    .filter((r) => {
      const from = String(r.effectiveFrom || '').slice(0, 10);
      const to = r.effectiveTo ? String(r.effectiveTo).slice(0, 10) : null;
      return from <= todayStr && (!to || todayStr <= to);
    })
    .sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')));
  if (coveringToday.length > 0) return Number(coveringToday[0].price) || 0;

  const openEnded = hist
    .filter((r) => !r.effectiveTo)
    .sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')));
  if (openEnded.length > 0) return Number(openEnded[0].price) || 0;

  const sorted = sortPriceHistory(hist);
  return Number(sorted[sorted.length - 1]?.price ?? uniformType.purchasePrice ?? 0);
}

/**
 * Returns the unit price valid for a Uniform Type on a specific date (YYYY-MM-DD).
 * - Matches entries where effectiveFrom <= dateStr && (!effectiveTo || dateStr <= effectiveTo)
 * - If multiple overlap, picks the one with the latest effectiveFrom
 * - Never changes old reports when a new future price rule is added!
 */
export function getUniformPriceOnDate(uniformType, dateStr) {
  if (!uniformType) return 0;
  const hist = Array.isArray(uniformType.priceHistory) ? uniformType.priceHistory : [];
  if (!hist.length) return Number(uniformType.purchasePrice) || 0;

  const target = String(dateStr || '').slice(0, 10);
  if (!target) return getCurrentUniformPrice(uniformType);

  const matches = hist
    .filter((r) => {
      const from = String(r.effectiveFrom || '').slice(0, 10);
      const to = r.effectiveTo ? String(r.effectiveTo).slice(0, 10) : null;
      return from <= target && (!to || target <= to);
    })
    .sort((a, b) => String(b.effectiveFrom || '').localeCompare(String(a.effectiveFrom || '')));

  if (matches.length > 0) return Number(matches[0].price) || 0;

  // Fallback for dates earlier than the very first rule
  const sorted = sortPriceHistory(hist);
  const earliest = sorted[0];
  if (earliest && target < String(earliest.effectiveFrom || '').slice(0, 10)) {
    return Number(earliest.price) || 0;
  }

  // Fallback to the latest rule prior to target date
  const prior = sorted.filter((r) => String(r.effectiveFrom || '').slice(0, 10) <= target);
  if (prior.length > 0) return Number(prior[prior.length - 1].price) || 0;

  return Number(uniformType.purchasePrice) || 0;
}

/**
 * Adds a new price rule and automatically closes any earlier open-ended rule
 * on the day before the new rule's effectiveFrom date.
 */
export function upsertPriceHistoryRule(existingHistory = [], newRule) {
  const cleanFrom = String(newRule.effectiveFrom || '').slice(0, 10);
  const cleanTo = newRule.effectiveTo ? String(newRule.effectiveTo).slice(0, 10) : null;
  const cleanPrice = Math.max(0, Number(newRule.price) || 0);
  const ruleId = newRule.id || `ph_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

  let list = existingHistory.filter((r) => r.id !== ruleId).map((r) => ({ ...r }));

  // Auto-close any open-ended rule starting strictly before this new rule
  if (!cleanTo) {
    const closeDate = subtractOneDayISO(cleanFrom);
    list = list.map((r) => {
      if (!r.effectiveTo && String(r.effectiveFrom || '').slice(0, 10) < cleanFrom) {
        return { ...r, effectiveTo: closeDate };
      }
      return r;
    });
  }

  list.push({
    id: ruleId,
    price: cleanPrice,
    effectiveFrom: cleanFrom,
    effectiveTo: cleanTo,
    note: String(newRule.note || '').trim(),
  });

  return sortPriceHistory(list);
}

export const MODULE_KEYS = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'uniformDashboard', label: 'Uniform Dashboard' },
  { id: 'issue', label: 'Issue' },
  { id: 'traineeHistory', label: 'Trainee History' },
  { id: 'reports', label: 'Reports' },
  { id: 'stock', label: 'Stock' },
  { id: 'plans', label: 'Plans & Budget' },
  { id: 'notes', label: 'Notes' },
  { id: 'admin', label: 'Admin Panel' },
];

export const PERMISSION_ACTIONS = ['view', 'create', 'edit', 'delete', 'export'];

export const SUPER_ADMIN_ROLE_ID = 'role_super_admin';

export function buildFullPermissions() {
  const perms = {};
  MODULE_KEYS.forEach((m) => {
    perms[m.id] = { view: true, create: true, edit: true, delete: true, export: true };
  });
  return perms;
}

export function isSuperAdminRole(roleOrId) {
  const id = typeof roleOrId === 'string' ? roleOrId : roleOrId?.id;
  return id === SUPER_ADMIN_ROLE_ID;
}

export function hasPermission(user, roles, moduleKey, action = 'view') {
  if (!user) return false;
  // Super Admin is permanently locked to full access across all modules
  if (user.roleId === SUPER_ADMIN_ROLE_ID || user.id === 'usr_superadmin') return true;
  const role = roles.find((r) => r.id === user.roleId);
  if (!role) return false;
  if (role.id === SUPER_ADMIN_ROLE_ID) return true;
  // Fallback for migrated roles that haven't explicitly toggled uniformDashboard or traineeHistory yet
  if (moduleKey === 'uniformDashboard' && !role.permissions?.uniformDashboard) {
    return Boolean(role.permissions?.dashboard?.[action]);
  }
  if (moduleKey === 'traineeHistory' && !role.permissions?.traineeHistory) {
    return Boolean(role.permissions?.issue?.[action]);
  }
  return Boolean(role.permissions?.[moduleKey]?.[action]);
}
