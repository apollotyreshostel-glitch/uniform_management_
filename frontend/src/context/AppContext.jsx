import React, { createContext, useContext, useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { loadState, saveState, resetStateToSeed } from '../services/storageService';
import { apiService, IS_API_CONFIGURED } from '../services/apiService';
import {
  computeInventoryLedger,
  hasPermission,
  normalizeCategoryAssignments,
  stockSkuKey,
  isSuperAdminRole,
  buildFullPermissions,
} from '../utils/inventory';
import { applyThemeColors } from '../utils/theme';
import { applyBranding } from '../utils/branding';
import { generateId, generateRefNo, todayISO } from '../utils/formatters';

const SESSION_KEY = 'usms_session_user_id';
const TOKEN_KEY = 'usms_auth_token';

const AppContext = createContext(null);

export function AppProvider({ children }) {
  const [state, setState] = useState(() => loadState());
  const [toasts, setToasts] = useState([]);
  const [dbStatus, setDbStatus] = useState(IS_API_CONFIGURED ? 'connecting' : 'local');
  const [syncStatus, setSyncStatus] = useState(IS_API_CONFIGURED ? 'connecting' : 'local'); // connecting | synced | syncing | error | offline
  const [lastSyncError, setLastSyncError] = useState('');
  const [sessionUserId, setSessionUserId] = useState(() => {
    try {
      return window.localStorage.getItem(SESSION_KEY) || '';
    } catch {
      return '';
    }
  });
  const [installPromptEvent, setInstallPromptEvent] = useState(null);
  const hydratedFromApiRef = useRef(false);
  const skipNextSyncRef = useRef(false);
  const syncTimerRef = useRef(null);
  const syncInFlightRef = useRef(false);
  const syncQueuedRef = useRef(false);
  const latestStateRef = useRef(state);
  const pendingDeletesRef = useRef({});
  const syncErrorToastShownRef = useRef(false);

  useEffect(() => {
    latestStateRef.current = state;
  }, [state]);

  const queueDelete = useCallback((collection, id) => {
    if (!id) return;
    const prev = pendingDeletesRef.current[collection] || [];
    if (!prev.includes(id)) {
      pendingDeletesRef.current[collection] = [...prev, id];
    }
  }, []);

  // Capture Chrome PWA install prompt so users can install the app directly
  useEffect(() => {
    const onBeforeInstall = (e) => {
      e.preventDefault();
      setInstallPromptEvent(e);
    };
    const onInstalled = () => {
      setInstallPromptEvent(null);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const installApp = useCallback(async () => {
    if (!installPromptEvent) return false;
    installPromptEvent.prompt();
    const choice = await installPromptEvent.userChoice;
    if (choice?.outcome === 'accepted') {
      setInstallPromptEvent(null);
      return true;
    }
    return false;
  }, [installPromptEvent]);

  // Safe non-destructive sync helper with in-flight mutex (prevents overlapping PUT storms)
  const pushSyncToBackend = useCallback(async (snapshot) => {
    if (!IS_API_CONFIGURED) return false;
    if (syncInFlightRef.current) {
      syncQueuedRef.current = true;
      return false;
    }
    syncInFlightRef.current = true;
    const deletesSnapshot = { ...pendingDeletesRef.current };
    setSyncStatus('syncing');
    try {
      await apiService.syncState({ ...snapshot, deletedIds: deletesSnapshot });
      // Clear only the deletedIds that were successfully acknowledged
      Object.entries(deletesSnapshot).forEach(([col, ids]) => {
        const remaining = (pendingDeletesRef.current[col] || []).filter(
          (id) => !(ids || []).includes(id)
        );
        if (remaining.length) pendingDeletesRef.current[col] = remaining;
        else delete pendingDeletesRef.current[col];
      });
      setDbStatus('connected');
      setSyncStatus('synced');
      setLastSyncError('');
      syncErrorToastShownRef.current = false;
      return true;
    } catch (err) {
      const msg = err?.message || 'Backend unreachable';
      setSyncStatus('error');
      setLastSyncError(msg);
      console.warn('[Sync] MongoDB sync failed (kept safely in localStorage):', msg);
      if (!syncErrorToastShownRef.current) {
        syncErrorToastShownRef.current = true;
        setToasts((prev) => [
          ...prev,
          {
            id: generateId('toast'),
            type: 'error',
            message: `Database sync failed (${msg}). Changes are saved locally — auto-retrying when server responds.`,
          },
        ]);
      }
      return false;
    } finally {
      syncInFlightRef.current = false;
      if (syncQueuedRef.current) {
        syncQueuedRef.current = false;
        setTimeout(() => {
          pushSyncToBackend(latestStateRef.current);
        }, 600);
      }
    }
  }, []);

  const hydrateFromBackend = useCallback(async () => {
    if (!IS_API_CONFIGURED) return false;
    setDbStatus('connecting');
    setSyncStatus('connecting');
    try {
      const res = await apiService.bootstrap();
      if (res?.data && Array.isArray(res.data.users) && res.data.users.length > 0) {
        skipNextSyncRef.current = true;
        hydratedFromApiRef.current = true;
        const lockedRoles = (res.data.roles || []).map((r) =>
          isSuperAdminRole(r) ? { ...r, system: true, permissions: buildFullPermissions() } : r
        );
        setState((prev) => ({
          ...prev,
          ...res.data,
          roles: lockedRoles.length ? lockedRoles : prev.roles,
          settings: res.data.settings
            ? { ...prev.settings, ...res.data.settings }
            : prev.settings,
        }));
      } else {
        hydratedFromApiRef.current = true;
      }
      setDbStatus('connected');
      setSyncStatus('synced');
      setLastSyncError('');
      return true;
    } catch (err) {
      setDbStatus('local');
      setSyncStatus('offline');
      setLastSyncError(err?.message || 'Backend offline');
      return false;
    }
  }, []);

  const retrySync = useCallback(async () => {
    if (!IS_API_CONFIGURED) return false;
    // If we were never hydrated, hydrate first before pushing any local changes
    if (!hydratedFromApiRef.current) {
      const ok = await hydrateFromBackend();
      return ok;
    }
    return pushSyncToBackend(latestStateRef.current);
  }, [hydrateFromBackend, pushSyncToBackend]);

  // Hydrate from MongoDB backend on startup when VITE_API_BASE_URL is configured
  useEffect(() => {
    if (!IS_API_CONFIGURED) return;
    hydrateFromBackend();
  }, [hydrateFromBackend]);

  // Persist to localStorage immediately & sync to MongoDB with safe 1.2s debounce
  useEffect(() => {
    saveState(state);
    if (!IS_API_CONFIGURED || !hydratedFromApiRef.current) return;
    if (skipNextSyncRef.current) {
      skipNextSyncRef.current = false;
      return;
    }
    if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    syncTimerRef.current = setTimeout(() => {
      pushSyncToBackend(state);
    }, 1200);
    return () => {
      if (syncTimerRef.current) clearTimeout(syncTimerRef.current);
    };
  }, [state, pushSyncToBackend]);

  // Auto-reconnect when browser comes back online & keep Render/Atlas warm every 4 minutes
  useEffect(() => {
    if (!IS_API_CONFIGURED) return;
    const onOnline = () => {
      retrySync();
    };
    window.addEventListener('online', onOnline);
    const keepAlive = setInterval(() => {
      if (document.hidden) return;
      apiService
        .health()
        .then((res) => {
          if (res?.database?.connected) {
            setDbStatus('connected');
            setSyncStatus((prev) => (prev === 'offline' || prev === 'error' ? 'synced' : prev));
          }
        })
        .catch(() => {
          // silently ignore background keep-alive failures
        });
    }, 4 * 60 * 1000);
    return () => {
      window.removeEventListener('online', onOnline);
      clearInterval(keepAlive);
    };
  }, [retrySync]);

  // Apply dynamic theme colors, dark mode, site name, favicon, app icon & PWA manifest globally
  useEffect(() => {
    const { primaryColor, secondaryColor, darkMode } = state.settings;
    applyThemeColors(primaryColor, secondaryColor);
    const html = document.documentElement;
    if (darkMode) html.classList.add('dark');
    else html.classList.remove('dark');
    applyBranding(state.settings);
  }, [state.settings]);

  const notify = useCallback((message, type = 'success') => {
    const id = generateId('toast');
    setToasts((prev) => [...prev, { id, message, type }]);
    setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 3400);
  }, []);

  const dismissToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const isAuthenticated = Boolean(
    sessionUserId && state.users.some((u) => u.id === sessionUserId && u.active !== false)
  );

  const activeUser = useMemo(() => {
    return (
      state.users.find((u) => u.id === sessionUserId) ||
      state.users.find((u) => u.id === state.activeUserId) ||
      state.users[0] || { id: 'usr_superadmin', name: 'Super Admin', username: 'superadmin', roleId: 'role_super_admin' }
    );
  }, [state.users, sessionUserId, state.activeUserId]);

  const login = useCallback(
    async (identifier, password) => {
      const cleanId = String(identifier || '').trim().toLowerCase();
      if (!cleanId || !password) {
        return { ok: false, error: 'Please enter username/email and password.' };
      }

      // Try backend bcrypt/JWT login first when API is connected
      if (IS_API_CONFIGURED && hydratedFromApiRef.current) {
        try {
          const res = await apiService.login({ username: cleanId, email: cleanId, password });
          if (res?.token && res?.user) {
            try {
              window.localStorage.setItem(TOKEN_KEY, res.token);
              window.localStorage.setItem(SESSION_KEY, res.user.id);
            } catch {
              // ignore storage errors
            }
            setSessionUserId(res.user.id);
            setState((prev) => ({
              ...prev,
              activeUserId: res.user.id,
              users: prev.users.map((u) =>
                u.id === res.user.id ? { ...u, lastLogin: new Date().toISOString() } : u
              ),
              activityLogs: withLog(prev, 'Login', 'Auth', `${res.user.name} signed in`),
            }));
            notify(`Welcome back, ${res.user.name}`);
            return { ok: true, user: res.user };
          }
        } catch (err) {
          // If backend returned an explicit auth failure, surface it directly
          if (/invalid|inactive|required/i.test(err.message || '')) {
            return { ok: false, error: err.message };
          }
          // Otherwise fall through to local credential check when offline
        }
      }

      const match = state.users.find(
        (u) =>
          (u.username?.toLowerCase() === cleanId || u.email?.toLowerCase() === cleanId) &&
          u.password === password
      );
      if (!match) {
        return { ok: false, error: 'Invalid username/email or password.' };
      }
      if (match.active === false) {
        return { ok: false, error: 'This account has been deactivated. Contact Super Admin.' };
      }

      try {
        window.localStorage.setItem(SESSION_KEY, match.id);
      } catch {
        // ignore storage errors
      }
      setSessionUserId(match.id);
      setState((prev) => ({
        ...prev,
        activeUserId: match.id,
        users: prev.users.map((u) =>
          u.id === match.id ? { ...u, lastLogin: new Date().toISOString() } : u
        ),
        activityLogs: withLog(prev, 'Login', 'Auth', `${match.name} signed in`),
      }));
      notify(`Welcome back, ${match.name}`);
      return { ok: true, user: match };
    },
    [state.users, notify]
  );

  const logout = useCallback(() => {
    const departing = state.users.find((u) => u.id === sessionUserId)?.name || 'User';
    try {
      window.localStorage.removeItem(SESSION_KEY);
      window.localStorage.removeItem(TOKEN_KEY);
    } catch {
      // ignore storage errors
    }
    setSessionUserId('');
    // Do NOT fire a full DB sync on logout so stale tabs never overwrite MongoDB
    skipNextSyncRef.current = true;
    setState((prev) => ({
      ...prev,
      activityLogs: withLog(prev, 'Logout', 'Auth', `${departing} signed out`),
    }));
    notify('You have been logged out', 'info');
  }, [state.users, sessionUserId, notify]);

  const activeRole = useMemo(() => {
    return state.roles.find((r) => r.id === activeUser.roleId) || state.roles[0];
  }, [state.roles, activeUser]);

  const can = useCallback(
    (moduleKey, action = 'view') => hasPermission(activeUser, state.roles, moduleKey, action),
    [activeUser, state.roles]
  );

  // Live computed global inventory ledger keyed by (uniformTypeId, sizeId)
  const inventoryLedger = useMemo(() => computeInventoryLedger(state), [state]);

  const ledgerMap = useMemo(() => {
    const map = new Map();
    inventoryLedger.forEach((row) => map.set(row.key, row));
    return map;
  }, [inventoryLedger]);

  // Fast lookup maps
  const categoryMap = useMemo(() => Object.fromEntries(state.categories.map((c) => [c.id, c])), [state.categories]);
  const commonItemMap = useMemo(() => Object.fromEntries(state.commonItems.map((c) => [c.id, c])), [state.commonItems]);
  const uniformMap = useMemo(() => Object.fromEntries(state.uniformTypes.map((u) => [u.id, u])), [state.uniformTypes]);
  const sizeMap = useMemo(() => Object.fromEntries(state.sizes.map((s) => [s.id, s])), [state.sizes]);
  const userMap = useMemo(() => Object.fromEntries(state.users.map((u) => [u.id, u])), [state.users]);
  const roleMap = useMemo(() => Object.fromEntries(state.roles.map((r) => [r.id, r])), [state.roles]);

  // Audit log helper
  const withLog = (prev, action, module, description) => {
    const actor = prev.users.find((u) => u.id === prev.activeUserId)?.name || 'System User';
    const entry = {
      id: generateId('act'),
      user: actor,
      action,
      module,
      timestamp: new Date().toISOString(),
      description,
    };
    return [entry, ...(prev.activityLogs || [])].slice(0, 250);
  };

  // Hierarchy lookup helpers
  const getCategoryAssignments = useCallback(
    (categoryId) => {
      const normalized = normalizeCategoryAssignments(state.categoryUniformMap[categoryId]);
      return normalized
        .map((entry) => {
          const uni = uniformMap[entry.uniformTypeId];
          if (!uni || uni.active === false) return null;
          return {
            uniformTypeId: uni.id,
            qtyPerPerson: entry.qtyPerPerson,
            uniformType: uni,
            commonItem: commonItemMap[uni.commonItemId] || null,
          };
        })
        .filter(Boolean);
    },
    [state.categoryUniformMap, uniformMap, commonItemMap]
  );

  const getUniformTypesForCommonItem = useCallback(
    (commonItemId) =>
      state.uniformTypes.filter((u) => u.commonItemId === commonItemId && u.active !== false),
    [state.uniformTypes]
  );

  const getSizesForUniform = useCallback(
    (uniformTypeId) => {
      const uni = uniformMap[uniformTypeId];
      if (!uni) return [];
      return (uni.sizeIds || [])
        .map((id) => sizeMap[id])
        .filter(Boolean)
        .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999));
    },
    [uniformMap, sizeMap]
  );

  const getAvailableStock = useCallback(
    (uniformTypeId, sizeId) => {
      if (!uniformTypeId || !sizeId) return 0;
      return ledgerMap.get(stockSkuKey(uniformTypeId, sizeId))?.availableStock ?? 0;
    },
    [ledgerMap]
  );

  // ---------------- SETTINGS / APPEARANCE ----------------
  const updateSettings = useCallback((patch, logDescription = null) => {
    setState((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        ...patch,
        labels: patch.labels
          ? { ...prev.settings.labels, ...patch.labels }
          : prev.settings.labels,
      },
      activityLogs: logDescription
        ? withLog(prev, 'Theme Updated', 'Admin Panel', logDescription)
        : prev.activityLogs,
    }));
  }, []);

  const toggleDarkMode = useCallback(() => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, darkMode: !prev.settings.darkMode },
    }));
  }, []);

  const toggleSidebar = useCallback(() => {
    setState((prev) => ({
      ...prev,
      settings: { ...prev.settings, sidebarCollapsed: !prev.settings.sidebarCollapsed },
    }));
  }, []);

  const switchActiveUser = useCallback(
    (userId) => {
      setState((prev) => {
        const target = prev.users.find((u) => u.id === userId);
        if (!target) return prev;
        return {
          ...prev,
          activeUserId: userId,
          activityLogs: withLog(prev, 'Switched User', 'System', `Active session switched to ${target.name}`),
        };
      });
      const targetUser = state.users.find((u) => u.id === userId);
      if (targetUser) notify(`Switched active user to ${targetUser.name}`, 'info');
    },
    [state.users, notify]
  );

  // ---------------- ISSUE MODULE ----------------
  const createIssue = useCallback(
    ({ employeeId = '', employeeName = '', categoryId, issueDate, remarks = '', items = [] }) => {
      const cleanName = (employeeName || '').trim();
      const cleanId = (employeeId || '').trim();

      if (!items.length) {
        const errorMsg = 'Select at least one uniform item to issue.';
        notify(errorMsg, 'error');
        return { ok: false, error: errorMsg };
      }

      const ledger = computeInventoryLedger(state);
      const lMap = new Map(ledger.map((r) => [r.key, r]));

      // Aggregate requested quantity per (uniformTypeId, sizeId) across regular + special rows
      const totalsBySku = new Map();
      for (const item of items) {
        const key = stockSkuKey(item.uniformTypeId, item.sizeId);
        totalsBySku.set(key, (totalsBySku.get(key) || 0) + Number(item.quantity));
      }

      for (const [key, reqQty] of totalsBySku.entries()) {
        const row = lMap.get(key);
        const avail = row ? row.availableStock : 0;
        if (reqQty > avail) {
          const errorMsg = `Insufficient stock for ${row?.uniformTypeName || 'item'} (Size ${row?.sizeLabel || ''}). Available: ${avail}, Requested: ${reqQty}.`;
          notify(errorMsg, 'error');
          return { ok: false, error: errorMsg };
        }
      }

      const uniById = Object.fromEntries(state.uniformTypes.map((u) => [u.id, u]));
      const catName = state.categories.find((c) => c.id === categoryId)?.name || 'Category';
      const actor = state.users.find((u) => u.id === state.activeUserId)?.name || 'Store Operator';
      const refNo = generateRefNo('ISS', state.issues.length);

      const createdIssue = {
        id: generateId('iss'),
        refNo,
        employeeId: cleanId,
        idStatus: cleanId ? 'ID Assigned' : 'Pending ID',
        employeeName: cleanName,
        categoryId,
        issueDate: issueDate || todayISO(),
        issuedBy: actor,
        remarks: remarks.trim(),
        items: items.map((i) => ({
          commonItemId: i.commonItemId || uniById[i.uniformTypeId]?.commonItemId || '',
          uniformTypeId: i.uniformTypeId,
          sizeId: i.sizeId,
          quantity: Number(i.quantity),
          isSpecial: Boolean(i.isSpecial),
        })),
      };

      const totalQty = createdIssue.items.reduce((s, i) => s + i.quantity, 0);
      const specialCount = createdIssue.items.filter((i) => i.isSpecial).length;

      setState((prev) => ({
        ...prev,
        issues: [createdIssue, ...prev.issues],
        activityLogs: withLog(
          prev,
          'Uniform Issued',
          'Issue',
          `Issued ${totalQty} pcs${specialCount ? ` (incl. ${specialCount} special)` : ''} (${refNo}) to ${cleanName || 'Unnamed'}${cleanId ? ` (${cleanId})` : ' — Pending ID'} — ${catName}`
        ),
      }));

      notify(
        cleanId
          ? `Issue ${refNo} recorded & stock deducted`
          : `Issue ${refNo} saved under Pending ID list`
      );
      return { ok: true, issue: createdIssue };
    },
    [state, notify]
  );

  // Updates ID on an existing Pending ID issue record WITHOUT duplicating transactions.
  // When updateAllMatching is true, assigns the ID to ALL pending transactions matching the same name + category.
  const updateIssueEmployeeId = useCallback(
    (issueId, newEmployeeId, { updateAllMatching = false } = {}) => {
      const cleanId = (newEmployeeId || '').trim();
      if (!cleanId) {
        notify('Please enter a valid Trainee / Employee ID.', 'error');
        return false;
      }
      let updatedCount = 0;
      setState((prev) => {
        const target = prev.issues.find((i) => i.id === issueId);
        if (!target) return prev;
        const targetName = (target.employeeName || '').trim().toLowerCase();
        const assignedAt = new Date().toISOString();

        const nextIssues = prev.issues.map((i) => {
          const isTarget = i.id === issueId;
          const isPendingSameTrainee =
            updateAllMatching &&
            (i.idStatus === 'Pending ID' || !String(i.employeeId || '').trim()) &&
            (i.employeeName || '').trim().toLowerCase() === targetName &&
            i.categoryId === target.categoryId;

          if (isTarget || isPendingSameTrainee) {
            updatedCount += 1;
            return {
              ...i,
              employeeId: cleanId,
              idStatus: 'ID Assigned',
              idAssignedAt: assignedAt,
            };
          }
          return i;
        });

        return {
          ...prev,
          issues: nextIssues,
          activityLogs: withLog(
            prev,
            'ID Assigned',
            'Issue',
            updatedCount > 1
              ? `Assigned ID "${cleanId}" to ${updatedCount} pending transaction(s) for ${target.employeeName}`
              : `Assigned ID "${cleanId}" to ${target.employeeName} (${target.refNo})`
          ),
        };
      });
      notify(
        updatedCount > 1
          ? `ID "${cleanId}" assigned across ${updatedCount} pending transactions`
          : `ID "${cleanId}" assigned — status updated to ID Assigned`
      );
      return true;
    },
    [notify]
  );

  const deleteIssue = useCallback(
    (issueId) => {
      queueDelete('issues', issueId);
      setState((prev) => {
        const target = prev.issues.find((i) => i.id === issueId);
        if (!target) return prev;
        return {
          ...prev,
          issues: prev.issues.filter((i) => i.id !== issueId),
          activityLogs: withLog(
            prev,
            'Issue Reversed',
            'Issue',
            `Deleted issue record ${target.refNo} (${target.employeeName}) and restored stock`
          ),
        };
      });
      notify('Issue record removed and stock restored', 'info');
    },
    [notify]
  );

  // ---------------- STOCK MODULE (Arrival + Manual Edit Only) ----------------
  const addStockArrival = useCallback(
    ({ commonItemId, uniformTypeId, sizeId, quantity, date, receivedBy, remarks = '' }) => {
      const qty = Number(quantity);
      if (!Number.isFinite(qty) || qty <= 0) {
        const errorMsg = 'Arrival quantity must be a positive number.';
        notify(errorMsg, 'error');
        return { ok: false, error: errorMsg };
      }
      if (!uniformTypeId || !sizeId) {
        const errorMsg = 'Please select Uniform Type and Size.';
        notify(errorMsg, 'error');
        return { ok: false, error: errorMsg };
      }

      const uni = state.uniformTypes.find((u) => u.id === uniformTypeId);
      const sizeLabel = state.sizes.find((s) => s.id === sizeId)?.label || '';
      const actor =
        (receivedBy || '').trim() ||
        state.users.find((u) => u.id === state.activeUserId)?.name ||
        'Store Manager';
      const refNo = generateRefNo('ARR', state.stockArrivals.length);

      const createdArrival = {
        id: generateId('arr'),
        refNo,
        commonItemId: commonItemId || uni?.commonItemId || '',
        uniformTypeId,
        sizeId,
        quantity: qty,
        date: date || todayISO(),
        receivedBy: actor,
        remarks: (remarks || '').trim(),
      };

      setState((prev) => ({
        ...prev,
        stockArrivals: [createdArrival, ...prev.stockArrivals],
        activityLogs: withLog(
          prev,
          'Stock Arrival',
          'Stock',
          `${refNo}: Received +${qty} pcs ${uni?.name || ''} (Size ${sizeLabel}) by ${actor}`
        ),
      }));

      notify(`Stock arrival ${refNo} added (+${qty})`);
      return { ok: true, arrival: createdArrival };
    },
    [state, notify]
  );

  // Manual Stock Edit: updates Available Stock & Min Stock cleanly WITHOUT polluting arrival history
  const editStockManual = useCallback(
    ({ uniformTypeId, sizeId, availableStock, minStock }) => {
      const targetAvail = Math.max(0, Math.floor(Number(availableStock) || 0));
      const targetMin = Math.max(0, Math.floor(Number(minStock) || 0));

      const ledger = computeInventoryLedger(state);
      const row = ledger.find(
        (r) => r.uniformTypeId === uniformTypeId && r.sizeId === sizeId
      );
      const arrived = row?.arrivedStock || 0;
      const issued = row?.issuedStock || 0;
      const prevAvail = row?.availableStock ?? 0;
      const prevMin = row?.minStock ?? 0;

      // Exact mathematical adjustment so Available = openingStock + arrived - issued === targetAvail
      const nextOpeningStock = targetAvail - arrived + issued;

      const actor =
        state.users.find((u) => u.id === state.activeUserId)?.name || 'Store Manager';
      const editEntry = {
        id: generateId('mse'),
        uniformTypeId,
        sizeId,
        previousAvailable: prevAvail,
        newAvailable: targetAvail,
        previousMinStock: prevMin,
        newMinStock: targetMin,
        editedBy: actor,
        editedAt: new Date().toISOString(),
      };

      setState((prev) => {
        const openingList = [...(prev.stockOpening || [])];
        const idx = openingList.findIndex(
          (o) => o.uniformTypeId === uniformTypeId && o.sizeId === sizeId
        );
        if (idx >= 0) {
          openingList[idx] = {
            ...openingList[idx],
            openingStock: nextOpeningStock,
            minStockOverride: targetMin,
          };
        } else {
          openingList.push({
            uniformTypeId,
            sizeId,
            openingStock: nextOpeningStock,
            minStockOverride: targetMin,
          });
        }
        const uniName = prev.uniformTypes.find((u) => u.id === uniformTypeId)?.name || 'Item';
        const sizeLabel = prev.sizes.find((s) => s.id === sizeId)?.label || '';
        return {
          ...prev,
          stockOpening: openingList,
          manualStockEdits: [editEntry, ...(prev.manualStockEdits || [])].slice(0, 200),
          activityLogs: withLog(
            prev,
            'Manual Stock Edit',
            'Stock',
            `Edited ${uniName} (Size ${sizeLabel}): Available ${prevAvail} → ${targetAvail}, Min ${prevMin} → ${targetMin}`
          ),
        };
      });

      notify('Stock quantity and minimum level updated');
      return { ok: true };
    },
    [state, notify]
  );

  // ---------------- PLANS & BUDGET (Scenarios) ----------------
  const savePlanningScenario = useCallback(
    (scenario) => {
      const isEdit = Boolean(scenario.id);
      setState((prev) => {
        const now = todayISO();
        const saved = {
          ...scenario,
          id: scenario.id || generateId('plan'),
          createdAt: scenario.createdAt || now,
          updatedAt: now,
        };
        const list = isEdit
          ? (prev.planningScenarios || []).map((p) => (p.id === saved.id ? saved : p))
          : [saved, ...(prev.planningScenarios || [])];
        return {
          ...prev,
          planningScenarios: list,
          activityLogs: withLog(
            prev,
            isEdit ? 'Plan Updated' : 'Plan Created',
            'Plans & Budget',
            `${isEdit ? 'Updated' : 'Created'} planning scenario "${saved.name}"`
          ),
        };
      });
      notify(isEdit ? 'Planning scenario updated' : 'Planning scenario saved');
    },
    [notify]
  );

  const deletePlanningScenario = useCallback(
    (scenarioId) => {
      queueDelete('planningScenarios', scenarioId);
      setState((prev) => {
        const target = (prev.planningScenarios || []).find((p) => p.id === scenarioId);
        return {
          ...prev,
          planningScenarios: (prev.planningScenarios || []).filter((p) => p.id !== scenarioId),
          activityLogs: withLog(
            prev,
            'Plan Deleted',
            'Plans & Budget',
            `Deleted planning scenario "${target?.name || ''}"`
          ),
        };
      });
      notify('Planning scenario deleted', 'info');
    },
    [notify]
  );

  // ---------------- NOTES / TO-DO ----------------
  const saveNote = useCallback(
    (note) => {
      const isEdit = Boolean(note.id);
      setState((prev) => {
        const now = todayISO();
        const saved = {
          ...note,
          id: note.id || generateId('note'),
          status: note.status || 'Pending',
          createdAt: note.createdAt || now,
          updatedAt: now,
        };
        const notes = isEdit
          ? prev.notes.map((n) => (n.id === saved.id ? saved : n))
          : [saved, ...prev.notes];
        return {
          ...prev,
          notes,
          activityLogs: withLog(
            prev,
            isEdit ? 'Task Updated' : 'Task Created',
            'Notes',
            `${isEdit ? 'Updated' : 'Created'} task "${saved.title}" (${saved.priority})`
          ),
        };
      });
      notify(isEdit ? 'Task updated' : 'Task created');
    },
    [notify]
  );

  const toggleNoteStatus = useCallback((noteId) => {
    setState((prev) => ({
      ...prev,
      notes: prev.notes.map((n) =>
        n.id === noteId
          ? {
              ...n,
              status: n.status === 'Completed' ? 'Pending' : 'Completed',
              updatedAt: todayISO(),
            }
          : n
      ),
    }));
  }, []);

  const deleteNote = useCallback(
    (noteId) => {
      queueDelete('notes', noteId);
      setState((prev) => {
        const target = prev.notes.find((n) => n.id === noteId);
        return {
          ...prev,
          notes: prev.notes.filter((n) => n.id !== noteId),
          activityLogs: withLog(prev, 'Task Deleted', 'Notes', `Deleted task "${target?.title || ''}"`),
        };
      });
      notify('Task deleted', 'info');
    },
    [notify]
  );

  // ---------------- ADMIN: USERS ----------------
  const saveUser = useCallback(
    (user) => {
      const isEdit = Boolean(user.id);
      setState((prev) => {
        const saved = {
          ...user,
          id: user.id || generateId('usr'),
          active: user.active !== undefined ? user.active : true,
          password: user.password || 'Password@123',
          lastLogin: user.lastLogin || null,
        };
        const users = isEdit
          ? prev.users.map((u) => (u.id === saved.id ? saved : u))
          : [...prev.users, saved];
        return {
          ...prev,
          users,
          activityLogs: withLog(
            prev,
            isEdit ? 'User Updated' : 'User Created',
            'Admin Panel',
            `${isEdit ? 'Updated' : 'Created'} user ${saved.name} (${saved.email})`
          ),
        };
      });
      notify(isEdit ? 'User updated' : 'User created');
    },
    [notify]
  );

  const deleteUser = useCallback(
    (userId) => {
      if (userId === state.activeUserId) {
        notify('Cannot delete the currently active session user.', 'error');
        return;
      }
      queueDelete('users', userId);
      setState((prev) => {
        const target = prev.users.find((u) => u.id === userId);
        return {
          ...prev,
          users: prev.users.filter((u) => u.id !== userId),
          activityLogs: withLog(prev, 'User Deleted', 'Admin Panel', `Deleted user ${target?.name || ''}`),
        };
      });
      notify('User deleted', 'info');
    },
    [state.activeUserId, notify]
  );

  const resetUserPassword = useCallback(
    (userId, newPassword) => {
      setState((prev) => {
        const target = prev.users.find((u) => u.id === userId);
        return {
          ...prev,
          users: prev.users.map((u) => (u.id === userId ? { ...u, password: newPassword } : u)),
          activityLogs: withLog(prev, 'Password Reset', 'Admin Panel', `Reset password for ${target?.name || ''}`),
        };
      });
      notify('Password reset successfully');
    },
    [notify]
  );

  // ---------------- ADMIN: ROLES ----------------
  const saveRole = useCallback(
    (role) => {
      if (isSuperAdminRole(role)) {
        notify('Super Admin permissions are permanently locked to full access.', 'info');
        return;
      }
      const isEdit = Boolean(role.id);
      setState((prev) => {
        const saved = {
          ...role,
          id: role.id || generateId('role'),
          system: role.system || false,
        };
        const roles = isEdit
          ? prev.roles.map((r) => (r.id === saved.id ? saved : r))
          : [...prev.roles, saved];
        return {
          ...prev,
          roles,
          activityLogs: withLog(
            prev,
            isEdit ? 'Role Updated' : 'Role Created',
            'Admin Panel',
            `${isEdit ? 'Updated permissions for' : 'Created'} role "${saved.name}"`
          ),
        };
      });
      notify(isEdit ? 'Role permissions updated' : 'Custom role created');
    },
    [notify]
  );

  const deleteRole = useCallback(
    (roleId) => {
      if (isSuperAdminRole(roleId)) {
        notify('Super Admin role cannot be deleted.', 'error');
        return;
      }
      const assignedCount = state.users.filter((u) => u.roleId === roleId).length;
      if (assignedCount > 0) {
        notify(`Cannot delete role assigned to ${assignedCount} user(s).`, 'error');
        return;
      }
      queueDelete('roles', roleId);
      setState((prev) => {
        const target = prev.roles.find((r) => r.id === roleId);
        return {
          ...prev,
          roles: prev.roles.filter((r) => r.id !== roleId),
          activityLogs: withLog(prev, 'Role Deleted', 'Admin Panel', `Deleted role "${target?.name || ''}"`),
        };
      });
      notify('Role deleted', 'info');
    },
    [state.users, notify]
  );

  // ---------------- ADMIN: CATEGORIES ----------------
  const saveCategory = useCallback(
    (cat) => {
      const isEdit = Boolean(cat.id);
      setState((prev) => {
        const saved = {
          ...cat,
          id: cat.id || generateId('cat'),
          active: cat.active !== undefined ? cat.active : true,
        };
        const categories = isEdit
          ? prev.categories.map((c) => (c.id === saved.id ? saved : c))
          : [...prev.categories, saved];
        const categoryUniformMap = isEdit
          ? prev.categoryUniformMap
          : { ...prev.categoryUniformMap, [saved.id]: [] };
        return {
          ...prev,
          categories,
          categoryUniformMap,
          activityLogs: withLog(
            prev,
            isEdit ? 'Category Updated' : 'Category Created',
            'Admin Panel',
            `${isEdit ? 'Updated' : 'Created'} category "${saved.name}"`
          ),
        };
      });
      notify(isEdit ? 'Category updated' : 'Category added');
    },
    [notify]
  );

  const deleteCategory = useCallback(
    (catId) => {
      queueDelete('categories', catId);
      setState((prev) => {
        const target = prev.categories.find((c) => c.id === catId);
        const nextMap = { ...prev.categoryUniformMap };
        delete nextMap[catId];
        return {
          ...prev,
          categories: prev.categories.filter((c) => c.id !== catId),
          categoryUniformMap: nextMap,
          activityLogs: withLog(prev, 'Category Deleted', 'Admin Panel', `Deleted category "${target?.name || ''}"`),
        };
      });
      notify('Category deleted', 'info');
    },
    [notify]
  );

  // ---------------- ADMIN: COMMON UNIFORM ITEMS ----------------
  const saveCommonItem = useCallback(
    (item) => {
      const isEdit = Boolean(item.id);
      setState((prev) => {
        const saved = {
          ...item,
          id: item.id || generateId('ci'),
          code: (item.code || item.name.slice(0, 3)).toUpperCase(),
          active: item.active !== undefined ? item.active : true,
        };
        const commonItems = isEdit
          ? prev.commonItems.map((c) => (c.id === saved.id ? saved : c))
          : [...prev.commonItems, saved];
        return {
          ...prev,
          commonItems,
          activityLogs: withLog(
            prev,
            isEdit ? 'Common Item Updated' : 'Common Item Created',
            'Admin Panel',
            `${isEdit ? 'Updated' : 'Created'} common uniform item "${saved.name}"`
          ),
        };
      });
      notify(isEdit ? 'Common item updated' : 'Common item created');
    },
    [notify]
  );

  const deleteCommonItem = useCallback(
    (commonItemId) => {
      const linked = state.uniformTypes.filter((u) => u.commonItemId === commonItemId).length;
      if (linked > 0) {
        notify(`Cannot delete common item with ${linked} linked uniform type(s). Delete or reassign them first.`, 'error');
        return;
      }
      queueDelete('commonItems', commonItemId);
      setState((prev) => {
        const target = prev.commonItems.find((c) => c.id === commonItemId);
        return {
          ...prev,
          commonItems: prev.commonItems.filter((c) => c.id !== commonItemId),
          activityLogs: withLog(prev, 'Common Item Deleted', 'Admin Panel', `Deleted common item "${target?.name || ''}"`),
        };
      });
      notify('Common item deleted', 'info');
    },
    [state.uniformTypes, notify]
  );

  // ---------------- ADMIN: UNIFORM TYPES ----------------
  const saveUniformType = useCallback(
    (uni) => {
      const isEdit = Boolean(uni.id);
      setState((prev) => {
        const saved = {
          ...uni,
          id: uni.id || generateId('ut'),
          commonItemId: uni.commonItemId || prev.commonItems[0]?.id || '',
          purchasePrice: Number(uni.purchasePrice) || 0,
          minStock: Number(uni.minStock) || 0,
          sizeIds: uni.sizeIds || [],
          active: uni.active !== undefined ? uni.active : true,
        };
        const uniformTypes = isEdit
          ? prev.uniformTypes.map((u) => (u.id === saved.id ? saved : u))
          : [...prev.uniformTypes, saved];
        return {
          ...prev,
          uniformTypes,
          activityLogs: withLog(
            prev,
            isEdit ? 'Uniform Type Updated' : 'Uniform Type Created',
            'Admin Panel',
            `${isEdit ? 'Updated' : 'Created'} uniform type "${saved.name}" (₹${saved.purchasePrice}, Min: ${saved.minStock})`
          ),
        };
      });
      notify(isEdit ? 'Uniform type updated' : 'Uniform type added');
    },
    [notify]
  );

  const deleteUniformType = useCallback(
    (uniId) => {
      queueDelete('uniformTypes', uniId);
      setState((prev) => {
        const target = prev.uniformTypes.find((u) => u.id === uniId);
        const nextMap = {};
        Object.entries(prev.categoryUniformMap).forEach(([catId, entries]) => {
          nextMap[catId] = normalizeCategoryAssignments(entries).filter(
            (e) => e.uniformTypeId !== uniId
          );
        });
        return {
          ...prev,
          uniformTypes: prev.uniformTypes.filter((u) => u.id !== uniId),
          categoryUniformMap: nextMap,
          activityLogs: withLog(prev, 'Uniform Type Deleted', 'Admin Panel', `Deleted uniform type "${target?.name || ''}"`),
        };
      });
      notify('Uniform type deleted', 'info');
    },
    [notify]
  );

  // ---------------- ADMIN: SIZES ----------------
  const saveSize = useCallback(
    (size) => {
      const isEdit = Boolean(size.id);
      setState((prev) => {
        const saved = {
          ...size,
          id: size.id || generateId('sz'),
          sortOrder: Number(size.sortOrder) || prev.sizes.length + 1,
        };
        const sizes = isEdit
          ? prev.sizes.map((s) => (s.id === saved.id ? saved : s))
          : [...prev.sizes, saved];
        return {
          ...prev,
          sizes,
          activityLogs: withLog(
            prev,
            isEdit ? 'Size Updated' : 'Size Created',
            'Admin Panel',
            `${isEdit ? 'Updated' : 'Created'} size "${saved.label}" (${saved.group})`
          ),
        };
      });
      notify(isEdit ? 'Size updated' : 'Size added');
    },
    [notify]
  );

  const deleteSize = useCallback(
    (sizeId) => {
      queueDelete('sizes', sizeId);
      setState((prev) => {
        const target = prev.sizes.find((s) => s.id === sizeId);
        return {
          ...prev,
          sizes: prev.sizes.filter((s) => s.id !== sizeId),
          uniformTypes: prev.uniformTypes.map((u) => ({
            ...u,
            sizeIds: (u.sizeIds || []).filter((id) => id !== sizeId),
          })),
          activityLogs: withLog(prev, 'Size Deleted', 'Admin Panel', `Deleted size "${target?.label || ''}"`),
        };
      });
      notify('Size deleted', 'info');
    },
    [notify]
  );

  const updateUniformSizes = useCallback(
    (uniformTypeId, sizeIds) => {
      setState((prev) => {
        const uni = prev.uniformTypes.find((u) => u.id === uniformTypeId);
        return {
          ...prev,
          uniformTypes: prev.uniformTypes.map((u) =>
            u.id === uniformTypeId ? { ...u, sizeIds } : u
          ),
          activityLogs: withLog(
            prev,
            'Sizes Mapped',
            'Admin Panel',
            `Updated ${sizeIds.length} assigned size(s) for ${uni?.name || uniformTypeId}`
          ),
        };
      });
      notify('Uniform type sizes updated');
    },
    [notify]
  );

  // ---------------- ADMIN: CATEGORY → UNIFORM TYPE + QTY PER PERSON ----------------
  const toggleCategoryUniformType = useCallback((categoryId, uniformTypeId, qtyPerPerson = 1) => {
    setState((prev) => {
      const current = normalizeCategoryAssignments(prev.categoryUniformMap[categoryId]);
      const exists = current.some((e) => e.uniformTypeId === uniformTypeId);
      const next = exists
        ? current.filter((e) => e.uniformTypeId !== uniformTypeId)
        : [...current, { uniformTypeId, qtyPerPerson: Math.max(1, Number(qtyPerPerson) || 1) }];
      const catName = prev.categories.find((c) => c.id === categoryId)?.name || categoryId;
      const uniName = prev.uniformTypes.find((u) => u.id === uniformTypeId)?.name || uniformTypeId;
      return {
        ...prev,
        categoryUniformMap: {
          ...prev.categoryUniformMap,
          [categoryId]: next,
        },
        activityLogs: withLog(
          prev,
          'Category Mapping Updated',
          'Admin Panel',
          `${exists ? 'Removed' : 'Assigned'} "${uniName}" ${exists ? 'from' : 'to'} "${catName}"`
        ),
      };
    });
  }, []);

  const updateCategoryQtyPerPerson = useCallback((categoryId, uniformTypeId, qtyPerPerson) => {
    const qty = Math.max(1, Number(qtyPerPerson) || 1);
    setState((prev) => {
      const current = normalizeCategoryAssignments(prev.categoryUniformMap[categoryId]);
      const next = current.map((e) =>
        e.uniformTypeId === uniformTypeId ? { ...e, qtyPerPerson: qty } : e
      );
      return {
        ...prev,
        categoryUniformMap: {
          ...prev.categoryUniformMap,
          [categoryId]: next,
        },
      };
    });
  }, []);

  // ---------------- BULK EXCEL IMPORT ----------------
  const importStockRows = useCallback(
    (rows = []) => {
      if (!rows.length) return;
      let createdMetaCount = 0;

      setState((prev) => {
        const commonItems = [...prev.commonItems];
        const uniformTypes = prev.uniformTypes.map((u) => ({ ...u, sizeIds: [...(u.sizeIds || [])] }));
        const sizes = [...prev.sizes];
        const stockOpening = [...(prev.stockOpening || [])];

        const findOrCreateCommon = (name) => {
          const clean = name.trim();
          const hit = commonItems.find((c) => c.name.toLowerCase() === clean.toLowerCase());
          if (hit) return hit;
          const obj = {
            id: generateId('ci'),
            name: clean,
            code: clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'ITM',
            description: 'Imported via Excel',
            active: true,
          };
          commonItems.push(obj);
          createdMetaCount += 1;
          return obj;
        };

        const findOrCreateSize = (label) => {
          const clean = label.trim();
          const hit = sizes.find((s) => s.label.toLowerCase() === clean.toLowerCase());
          if (hit) return hit;
          const obj = {
            id: generateId('sz'),
            label: clean,
            group: /^\d+$/.test(clean) ? 'Numeric' : 'General',
            sortOrder: sizes.length + 1,
          };
          sizes.push(obj);
          createdMetaCount += 1;
          return obj;
        };

        const findOrCreateUniform = (commonItemId, name, minStock, purchasePrice) => {
          const clean = name.trim();
          const hit = uniformTypes.find(
            (u) => u.commonItemId === commonItemId && u.name.toLowerCase() === clean.toLowerCase()
          );
          if (hit) {
            if (purchasePrice > 0) hit.purchasePrice = purchasePrice;
            if (minStock >= 0) hit.minStock = minStock;
            return hit;
          }
          const obj = {
            id: generateId('ut'),
            commonItemId,
            name: clean,
            code: clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'UNI',
            purchasePrice: purchasePrice || 0,
            minStock: minStock ?? 10,
            unit: 'Pcs',
            description: 'Imported via Excel',
            sizeIds: [],
            active: true,
          };
          uniformTypes.push(obj);
          createdMetaCount += 1;
          return obj;
        };

        rows.forEach((r) => {
          const ci = findOrCreateCommon(r.commonItem);
          const sz = findOrCreateSize(r.size);
          const ut = findOrCreateUniform(ci.id, r.uniformType, r.minStock, r.purchasePrice);
          if (!ut.sizeIds.includes(sz.id)) ut.sizeIds.push(sz.id);

          // Compute exact openingStock so Available = openingStock + arrived - issued === r.availableStock
          const arrivedQty = prev.stockArrivals
            .filter((a) => a.uniformTypeId === ut.id && a.sizeId === sz.id)
            .reduce((s, a) => s + Number(a.quantity || 0), 0);
          const issuedQty = prev.issues.reduce(
            (s, iss) =>
              s +
              iss.items
                .filter((it) => it.uniformTypeId === ut.id && it.sizeId === sz.id)
                .reduce((sum, it) => sum + Number(it.quantity || 0), 0),
            0
          );
          const nextOpening = Math.max(0, Number(r.availableStock) || 0) - arrivedQty + issuedQty;

          const oIdx = stockOpening.findIndex(
            (o) => o.uniformTypeId === ut.id && o.sizeId === sz.id
          );
          if (oIdx >= 0) {
            stockOpening[oIdx] = {
              ...stockOpening[oIdx],
              openingStock: nextOpening,
              minStockOverride: r.minStock,
            };
          } else {
            stockOpening.push({
              uniformTypeId: ut.id,
              sizeId: sz.id,
              openingStock: nextOpening,
              minStockOverride: r.minStock,
            });
          }
        });

        return {
          ...prev,
          commonItems,
          uniformTypes,
          sizes,
          stockOpening,
          activityLogs: withLog(
            prev,
            'Excel Stock Import',
            'Stock',
            `Imported ${rows.length} stock row(s) from Excel${createdMetaCount ? ` (${createdMetaCount} new catalog items created)` : ''}`
          ),
        };
      });

      notify(`Imported ${rows.length} stock row(s) from Excel`);
    },
    [notify]
  );

  const importIssueRows = useCallback(
    (rows = []) => {
      if (!rows.length) return;

      setState((prev) => {
        const categories = [...prev.categories];
        const commonItems = [...prev.commonItems];
        const uniformTypes = prev.uniformTypes.map((u) => ({ ...u, sizeIds: [...(u.sizeIds || [])] }));
        const sizes = [...prev.sizes];
        const categoryUniformMap = { ...prev.categoryUniformMap };
        const actor = prev.users.find((u) => u.id === prev.activeUserId)?.name || 'Super Admin';

        const findOrCreateCat = (name) => {
          const clean = name.trim();
          const hit = categories.find((c) => c.name.toLowerCase() === clean.toLowerCase());
          if (hit) return hit;
          const obj = {
            id: generateId('cat'),
            name: clean,
            code: clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'CAT',
            description: 'Imported via Excel',
            active: true,
          };
          categories.push(obj);
          categoryUniformMap[obj.id] = [];
          return obj;
        };

        const findOrCreateCommon = (name) => {
          const clean = name.trim();
          const hit = commonItems.find((c) => c.name.toLowerCase() === clean.toLowerCase());
          if (hit) return hit;
          const obj = {
            id: generateId('ci'),
            name: clean,
            code: clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'ITM',
            description: 'Imported via Excel',
            active: true,
          };
          commonItems.push(obj);
          return obj;
        };

        const findOrCreateSize = (label) => {
          const clean = label.trim();
          const hit = sizes.find((s) => s.label.toLowerCase() === clean.toLowerCase());
          if (hit) return hit;
          const obj = {
            id: generateId('sz'),
            label: clean,
            group: /^\d+$/.test(clean) ? 'Numeric' : 'General',
            sortOrder: sizes.length + 1,
          };
          sizes.push(obj);
          return obj;
        };

        const findOrCreateUniform = (commonItemId, name) => {
          const clean = name.trim();
          const hit = uniformTypes.find(
            (u) => u.commonItemId === commonItemId && u.name.toLowerCase() === clean.toLowerCase()
          );
          if (hit) return hit;
          const obj = {
            id: generateId('ut'),
            commonItemId,
            name: clean,
            code: clean.replace(/[^A-Za-z0-9]/g, '').slice(0, 4).toUpperCase() || 'UNI',
            purchasePrice: 0,
            minStock: 10,
            unit: 'Pcs',
            description: 'Imported via Excel',
            sizeIds: [],
            active: true,
          };
          uniformTypes.push(obj);
          return obj;
        };

        // Group rows by Date + Name + ID + Category into one consolidated issue transaction
        const grouped = new Map();
        rows.forEach((r) => {
          const cat = findOrCreateCat(r.category);
          const ci = findOrCreateCommon(r.commonItem);
          const sz = findOrCreateSize(r.size);
          const ut = findOrCreateUniform(ci.id, r.uniformType);
          if (!ut.sizeIds.includes(sz.id)) ut.sizeIds.push(sz.id);

          // Ensure mapping exists so Uniform Dashboard category section includes it
          const existingMap = normalizeCategoryAssignments(categoryUniformMap[cat.id]);
          if (!existingMap.some((e) => e.uniformTypeId === ut.id)) {
            categoryUniformMap[cat.id] = [...existingMap, { uniformTypeId: ut.id, qtyPerPerson: 1 }];
          }

          const gKey = `${r.date}__${r.name.trim().toLowerCase()}__${(r.employeeId || '').trim().toLowerCase()}__${cat.id}`;
          if (!grouped.has(gKey)) {
            const cleanId = (r.employeeId || '').trim();
            grouped.set(gKey, {
              employeeName: r.name.trim(),
              employeeId: cleanId,
              idStatus: cleanId ? 'ID Assigned' : 'Pending ID',
              categoryId: cat.id,
              issueDate: r.date,
              issuedBy: actor,
              remarks: (r.remarks || '').trim(),
              items: [],
            });
          }
          grouped.get(gKey).items.push({
            commonItemId: ci.id,
            uniformTypeId: ut.id,
            sizeId: sz.id,
            quantity: r.quantity,
            isSpecial: false,
          });
        });

        const newIssues = [];
        let seq = prev.issues.length;
        grouped.forEach((entry) => {
          const refNo = generateRefNo('ISS', seq);
          seq += 1;
          newIssues.push({
            id: generateId('iss'),
            refNo,
            ...entry,
          });
        });

        return {
          ...prev,
          categories,
          commonItems,
          uniformTypes,
          sizes,
          categoryUniformMap,
          issues: [...newIssues, ...prev.issues],
          activityLogs: withLog(
            prev,
            'Excel Issue Import',
            'Issue',
            `Imported ${newIssues.length} issue transaction(s) (${rows.length} line items) from Excel`
          ),
        };
      });

      notify(`Imported ${rows.length} issued item row(s) from Excel`);
    },
    [notify]
  );

  // ---------------- EXCEL STOCK UPDATE IMPORT (Add / Replace Methods) ----------------
  const applyStockUpdateImport = useCallback(
    (updateRows = []) => {
      if (!updateRows.length) return false;

      const batchTag = `STK-${new Date().toISOString().slice(0, 10).replace(/-/g, '')}-${Math.random()
        .toString(36)
        .slice(2, 5)
        .toUpperCase()}`;
      const today = todayISO();

      setState((prev) => {
        const stockOpening = [...prev.stockOpening];
        const stockArrivals = [...prev.stockArrivals];
        const manualStockEdits = [...(prev.manualStockEdits || [])];
        const actor = prev.users.find((u) => u.id === prev.activeUserId)?.name || 'Store Manager';
        let arrivalSeq = stockArrivals.length;
        let addCount = 0;
        let replaceCount = 0;

        updateRows.forEach((r) => {
          const arrivedQty = stockArrivals
            .filter((a) => a.uniformTypeId === r.uniformTypeId && a.sizeId === r.sizeId)
            .reduce((s, a) => s + Number(a.quantity || 0), 0);
          const issuedQty = prev.issues.reduce(
            (s, iss) =>
              s +
              (iss.items || [])
                .filter((it) => it.uniformTypeId === r.uniformTypeId && it.sizeId === r.sizeId)
                .reduce((sum, it) => sum + Number(it.quantity || 0), 0),
            0
          );

          const openIdx = stockOpening.findIndex(
            (o) => o.uniformTypeId === r.uniformTypeId && o.sizeId === r.sizeId
          );
          const currentOpen = openIdx >= 0 ? Number(stockOpening[openIdx].openingStock || 0) : 0;
          const currentAvail = Math.max(0, currentOpen + arrivedQty - issuedQty);

          if (r.method === 'ADD') {
            addCount += 1;
            if (r.enteredQty > 0) {
              const refNo = generateRefNo('ARR', arrivalSeq);
              arrivalSeq += 1;
              stockArrivals.unshift({
                id: generateId('arr'),
                refNo,
                commonItemId: r.commonItemId,
                uniformTypeId: r.uniformTypeId,
                sizeId: r.sizeId,
                quantity: r.enteredQty,
                date: r.date,
                receivedBy: actor,
                remarks: `Excel Stock Update (${batchTag})`,
              });
            }
          } else {
            replaceCount += 1;
            const nextOpening = Math.max(0, Number(r.enteredQty)) - arrivedQty + issuedQty;
            if (openIdx >= 0) {
              stockOpening[openIdx] = {
                ...stockOpening[openIdx],
                openingStock: nextOpening,
              };
            } else {
              stockOpening.push({
                uniformTypeId: r.uniformTypeId,
                sizeId: r.sizeId,
                openingStock: nextOpening,
              });
            }
            manualStockEdits.unshift({
              id: generateId('med'),
              uniformTypeId: r.uniformTypeId,
              sizeId: r.sizeId,
              previousAvailable: currentAvail,
              newAvailable: Math.max(0, Number(r.enteredQty)),
              previousMinStock: r.minStock ?? 10,
              newMinStock: r.minStock ?? 10,
              date: r.date,
              editedBy: actor,
              editedAt: `${r.date}T12:00:00.000Z`,
              remarks: `Excel Replace (${batchTag})`,
            });
          }
        });

        return {
          ...prev,
          stockOpening,
          stockArrivals,
          manualStockEdits,
          activityLogs: withLog(
            prev,
            'Excel Stock Update',
            'Stock',
            `Applied ${updateRows.length} stock update(s) from Excel (${addCount} Added, ${replaceCount} Replaced) — Ref ${batchTag}`
          ),
        };
      });

      notify(`Updated ${updateRows.length} stock record(s) from Excel (${batchTag})`);
      return true;
    },
    [notify]
  );

  // ---------------- BULK ISSUE IMPORT (Grouped by Trainee, Atomic Stock Check) ----------------
  const commitBulkIssueImport = useCallback(
    (traineeGroups = [], importRef = '', fingerprint = '') => {
      if (!traineeGroups.length) {
        return { ok: false, error: 'No trainee groups to import.' };
      }

      // Synchronous pre-check against live ledger so caller receives immediate status
      const liveLedger = computeInventoryLedger(state);
      const liveMap = new Map(liveLedger.map((r) => [r.key, r]));
      const demandTotals = new Map();

      traineeGroups.forEach((group) => {
        (group.rows || []).forEach((row) => {
          const key = stockSkuKey(row.uniformTypeId, row.sizeId);
          demandTotals.set(key, (demandTotals.get(key) || 0) + Number(row.quantity || 0));
        });
      });

      for (const [skuKey, reqQty] of demandTotals.entries()) {
        const rec = liveMap.get(skuKey);
        const avail = rec ? rec.availableStock : 0;
        if (reqQty > avail) {
          const msg = `Insufficient stock for ${rec?.uniformTypeName || 'item'} (Size ${rec?.sizeLabel || ''}). Available: ${avail}, Required: ${reqQty}.`;
          notify(msg, 'error');
          return { ok: false, error: msg };
        }
      }

      const today = todayISO();
      const actor = state.users.find((u) => u.id === state.activeUserId)?.name || 'Store Operator';
      const batchRef = importRef || `IMP-ISS-${Date.now().toString(36).toUpperCase()}`;
      const remarkText = fingerprint
        ? `Bulk Excel Import · Ref: ${batchRef} · ${fingerprint}`
        : `Bulk Excel Import · Ref: ${batchRef}`;

      let totalUnits = 0;
      const newIssues = [];
      let seq = state.issues.length;

      traineeGroups.forEach((group) => {
        const cleanId = (group.employeeId || '').trim();
        const refNo = generateRefNo('ISS', seq);
        seq += 1;

        const items = (group.rows || []).map((row) => {
          totalUnits += Number(row.quantity || 0);
          return {
            commonItemId: row.commonItemId,
            uniformTypeId: row.uniformTypeId,
            sizeId: row.sizeId,
            quantity: Number(row.quantity),
            isSpecial: false,
          };
        });

        newIssues.push({
          id: generateId('iss'),
          refNo,
          employeeId: cleanId,
          idStatus: cleanId ? 'ID Assigned' : 'Pending ID',
          employeeName: group.employeeName.trim(),
          categoryId: group.categoryId,
          issueDate: group.issueDate || today,
          issuedBy: actor,
          remarks: remarkText,
          importRef: batchRef,
          items,
        });
      });

      const pendingCount = newIssues.filter((i) => i.idStatus === 'Pending ID').length;

      setState((prev) => ({
        ...prev,
        issues: [...newIssues, ...prev.issues],
        activityLogs: withLog(
          prev,
          'Excel Issue Import',
          'Issue',
          `Bulk imported ${newIssues.length} trainee transaction(s) (${totalUnits} units, ${pendingCount} Pending ID) — Ref ${batchRef}`
        ),
      }));

      notify(
        `Imported ${newIssues.length} issue transaction(s) (${totalUnits} units)${
          pendingCount ? ` · ${pendingCount} Pending ID` : ''
        }`
      );
      return { ok: true, count: newIssues.length, issues: newIssues };
    },
    [state, notify]
  );

  // ---------------- RESET DEMO DATA ----------------
  const resetDemoData = useCallback(async () => {
    if (IS_API_CONFIGURED && hydratedFromApiRef.current) {
      try {
        const res = await apiService.resetState();
        if (res?.data) {
          skipNextSyncRef.current = true;
          setState(res.data);
          notify('Database & demo data reset to defaults', 'info');
          return;
        }
      } catch (err) {
        console.warn('[Reset] Backend reset unavailable, resetting locally:', err.message);
      }
    }
    const fresh = resetStateToSeed();
    setState(fresh);
    notify('Demo data has been reset to defaults', 'info');
  }, [notify]);

  const value = {
    state,
    dbStatus,
    syncStatus,
    lastSyncError,
    retrySync,
    isAuthenticated,
    login,
    logout,
    canInstallApp: Boolean(installPromptEvent),
    installApp,
    activeUser,
    activeRole,
    can,
    inventoryLedger,
    ledgerMap,
    categoryMap,
    commonItemMap,
    uniformMap,
    sizeMap,
    userMap,
    roleMap,
    toasts,
    notify,
    dismissToast,
    getCategoryAssignments,
    getUniformTypesForCommonItem,
    getSizesForUniform,
    getAvailableStock,
    // Actions
    updateSettings,
    toggleDarkMode,
    toggleSidebar,
    switchActiveUser,
    createIssue,
    updateIssueEmployeeId,
    deleteIssue,
    addStockArrival,
    editStockManual,
    savePlanningScenario,
    deletePlanningScenario,
    saveNote,
    toggleNoteStatus,
    deleteNote,
    saveUser,
    deleteUser,
    resetUserPassword,
    saveRole,
    deleteRole,
    saveCategory,
    deleteCategory,
    saveCommonItem,
    deleteCommonItem,
    saveUniformType,
    deleteUniformType,
    saveSize,
    deleteSize,
    updateUniformSizes,
    toggleCategoryUniformType,
    updateCategoryQtyPerPerson,
    importStockRows,
    importIssueRows,
    applyStockUpdateImport,
    commitBulkIssueImport,
    resetDemoData,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
