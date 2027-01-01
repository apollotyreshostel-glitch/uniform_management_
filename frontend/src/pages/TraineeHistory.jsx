import React, { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Search,
  UserSearch,
  Plus,
  Calendar,
  Boxes,
  FileText,
  Clock,
  UserPlus,
  ArrowUpDown,
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { usePermissions } from '../hooks/usePermissions';
import { Badge, EmptyState, Modal, Pagination } from '../components/ui/Primitives';
import { AccessDenied } from '../components/ui/Feedback';
import { IssueSlipModal } from '../components/shared/IssueSlipModal';
import { formatDate, formatNumber, todayISO, isDateInRange } from '../utils/formatters';
import { stockSkuKey } from '../utils/inventory';

export function TraineeHistoryPage() {
  const {
    state,
    categoryMap,
    commonItemMap,
    uniformMap,
    sizeMap,
    getCategoryAssignments,
    getSizesForUniform,
    getAvailableStock,
    createIssue,
    updateIssueEmployeeId,
    notify,
  } = useApp();
  const { canView } = usePermissions('traineeHistory');
  const { canCreate: canIssueCreate, canEdit: canIssueEdit } = usePermissions('issue');
  const navigate = useNavigate();

  // Search state
  const [activeTab, setActiveTab] = useState('search'); // search | pending
  const [idQuery, setIdQuery] = useState('');
  const [searchedId, setSearchedId] = useState('');
  const [pendingNameQuery, setPendingNameQuery] = useState('');

  // History table filters / sort / pagination
  const [tblSearch, setTblSearch] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [commonFilter, setCommonFilter] = useState('All');
  const [uniformFilter, setUniformFilter] = useState('All');
  const [sortBy, setSortBy] = useState('date_desc'); // date_desc | date_asc | common | uniform | qty_desc | qty_asc
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  // Modals
  const [issueModalOpen, setIssueModalOpen] = useState(false);
  const [issueDate, setIssueDate] = useState(todayISO());
  const [issueRemarks, setIssueRemarks] = useState('');
  const [selections, setSelections] = useState({});
  const [issueFormError, setIssueFormError] = useState('');
  const [slipIssue, setSlipIssue] = useState(null);

  // Pending ID assignment modal
  const [assignTarget, setAssignTarget] = useState(null);
  const [assignIdInput, setAssignIdInput] = useState('');
  const [assignAllMatching, setAssignAllMatching] = useState(true);

  // Distinct assigned IDs for autocomplete datalist
  const knownIds = useMemo(() => {
    const map = new Map();
    (state.issues || []).forEach((iss) => {
      const id = String(iss.employeeId || '').trim();
      if (!id) return;
      const key = id.toLowerCase();
      if (!map.has(key)) {
        map.set(key, { id, name: iss.employeeName });
      }
    });
    return Array.from(map.values()).sort((a, b) => a.id.localeCompare(b.id));
  }, [state.issues]);

  // All matching issue transactions for searched Trainee ID
  const traineeIssues = useMemo(() => {
    const needle = searchedId.trim().toLowerCase();
    if (!needle) return [];
    return (state.issues || []).filter(
      (iss) => String(iss.employeeId || '').trim().toLowerCase() === needle
    );
  }, [state.issues, searchedId]);

  // Aggregated trainee summary profile
  const traineeProfile = useMemo(() => {
    if (!traineeIssues.length) return null;
    const sortedByDate = [...traineeIssues].sort((a, b) =>
      String(a.issueDate || '').localeCompare(String(b.issueDate || ''))
    );
    const first = sortedByDate[0];
    const latest = sortedByDate[sortedByDate.length - 1];
    const totalUniforms = traineeIssues.reduce(
      (sum, iss) => sum + (iss.items || []).reduce((s, it) => s + Number(it.quantity || 0), 0),
      0
    );

    return {
      employeeId: latest.employeeId || searchedId.trim(),
      employeeName: latest.employeeName || first.employeeName || '—',
      categoryId: latest.categoryId || first.categoryId || '',
      categoryName: categoryMap[latest.categoryId || first.categoryId]?.name || '—',
      totalTransactions: traineeIssues.length,
      totalUniforms,
      firstIssueDate: first.issueDate || '',
      latestIssueDate: latest.issueDate || '',
    };
  }, [traineeIssues, searchedId, categoryMap]);

  // Flatten ALL issued items across ALL transactions for the trainee
  const allHistoryRows = useMemo(() => {
    const rows = [];
    traineeIssues.forEach((iss) => {
      (iss.items || []).forEach((it, idx) => {
        const uni = uniformMap[it.uniformTypeId];
        const ciId = it.commonItemId || uni?.commonItemId || '';
        const commonItemName = commonItemMap[ciId]?.name || 'Other';
        const uniformTypeName = uni?.name || 'Unknown Type';
        const sizeLabel = sizeMap[it.sizeId]?.label || '—';
        rows.push({
          rowKey: `${iss.id}_${idx}`,
          issueId: iss.id,
          issueObj: iss,
          issueDate: iss.issueDate || '',
          commonItemId: ciId,
          commonItemName,
          uniformTypeId: it.uniformTypeId,
          uniformTypeName,
          sizeLabel,
          quantity: Number(it.quantity || 0),
          refNo: iss.refNo || '—',
          issuedBy: iss.issuedBy || '—',
          isSpecial: Boolean(it.isSpecial),
        });
      });
    });
    return rows;
  }, [traineeIssues, commonItemMap, uniformMap, sizeMap]);

  // Filter options derived from this trainee's records
  const historyCommonOptions = useMemo(() => {
    const seen = new Map();
    allHistoryRows.forEach((r) => {
      if (r.commonItemId && !seen.has(r.commonItemId)) {
        seen.set(r.commonItemId, r.commonItemName);
      }
    });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [allHistoryRows]);

  const historyUniformOptions = useMemo(() => {
    const seen = new Map();
    allHistoryRows.forEach((r) => {
      if (commonFilter !== 'All' && r.commonItemId !== commonFilter) return;
      if (r.uniformTypeId && !seen.has(r.uniformTypeId)) {
        seen.set(r.uniformTypeId, r.uniformTypeName);
      }
    });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [allHistoryRows, commonFilter]);

  // Filtered + Sorted history rows
  const filteredHistoryRows = useMemo(() => {
    const q = tblSearch.trim().toLowerCase();
    const list = allHistoryRows.filter((r) => {
      if (!isDateInRange(r.issueDate, dateFrom, dateTo)) return false;
      if (commonFilter !== 'All' && r.commonItemId !== commonFilter) return false;
      if (uniformFilter !== 'All' && r.uniformTypeId !== uniformFilter) return false;
      if (
        q &&
        !`${r.commonItemName} ${r.uniformTypeName} ${r.sizeLabel} ${r.refNo} ${r.issuedBy}`
          .toLowerCase()
          .includes(q)
      ) {
        return false;
      }
      return true;
    });

    list.sort((a, b) => {
      if (sortBy === 'date_asc') return a.issueDate.localeCompare(b.issueDate);
      if (sortBy === 'common') return a.commonItemName.localeCompare(b.commonItemName);
      if (sortBy === 'uniform') return a.uniformTypeName.localeCompare(b.uniformTypeName);
      if (sortBy === 'qty_desc') return b.quantity - a.quantity;
      if (sortBy === 'qty_asc') return a.quantity - b.quantity;
      return b.issueDate.localeCompare(a.issueDate);
    });

    return list;
  }, [allHistoryRows, tblSearch, dateFrom, dateTo, commonFilter, uniformFilter, sortBy]);

  const pagedHistory = filteredHistoryRows.slice((page - 1) * pageSize, page * pageSize);

  // Pending ID records searchable by Name
  const pendingEntries = useMemo(() => {
    const q = pendingNameQuery.trim().toLowerCase();
    return (state.issues || []).filter((iss) => {
      const isPending = iss.idStatus === 'Pending ID' || !String(iss.employeeId || '').trim();
      if (!isPending) return false;
      if (!q) return true;
      const catName = (categoryMap[iss.categoryId]?.name || '').toLowerCase();
      return (
        String(iss.employeeName || '').toLowerCase().includes(q) ||
        String(iss.refNo || '').toLowerCase().includes(q) ||
        catName.includes(q)
      );
    });
  }, [state.issues, pendingNameQuery, categoryMap]);

  // Count how many other pending rows share exact same name + category for assignTarget
  const matchingPendingCount = useMemo(() => {
    if (!assignTarget) return 0;
    const tName = String(assignTarget.employeeName || '').trim().toLowerCase();
    return (state.issues || []).filter(
      (i) =>
        (i.idStatus === 'Pending ID' || !String(i.employeeId || '').trim()) &&
        String(i.employeeName || '').trim().toLowerCase() === tName &&
        i.categoryId === assignTarget.categoryId
    ).length;
  }, [assignTarget, state.issues]);

  // Assigned uniform types for the currently searched trainee's category
  const assignedForTrainee = useMemo(() => {
    if (!traineeProfile?.categoryId) return [];
    return getCategoryAssignments(traineeProfile.categoryId);
  }, [traineeProfile, getCategoryAssignments]);

  const handleSearch = (e) => {
    e?.preventDefault();
    const clean = idQuery.trim();
    if (!clean) {
      notify('Please enter a Trainee ID to search.', 'error');
      return;
    }
    setSearchedId(clean);
    setActiveTab('search');
    setPage(1);
  };

  const clearSearch = () => {
    setIdQuery('');
    setSearchedId('');
    setTblSearch('');
    setDateFrom('');
    setDateTo('');
    setCommonFilter('All');
    setUniformFilter('All');
    setPage(1);
  };

  const openQuickIssueModal = () => {
    if (!traineeProfile) return;
    const init = {};
    assignedForTrainee.forEach(({ uniformType, qtyPerPerson }) => {
      const sizes = getSizesForUniform(uniformType.id);
      init[uniformType.id] = {
        selected: false,
        sizeId: sizes[0]?.id || '',
        quantity: qtyPerPerson || 1,
      };
    });
    setSelections(init);
    setIssueDate(todayISO());
    setIssueRemarks('');
    setIssueFormError('');
    setIssueModalOpen(true);
  };

  const handleQuickIssueSubmit = (e) => {
    e.preventDefault();
    if (!traineeProfile) return;
    setIssueFormError('');

    const items = [];
    for (const { uniformType } of assignedForTrainee) {
      const sel = selections[uniformType.id];
      if (!sel?.selected) continue;
      if (!sel.sizeId) {
        setIssueFormError(`Select a size for ${uniformType.name}.`);
        return;
      }
      const qty = Number(sel.quantity);
      if (!Number.isInteger(qty) || qty <= 0) {
        setIssueFormError(`Enter a valid positive quantity for ${uniformType.name}.`);
        return;
      }
      items.push({
        commonItemId: uniformType.commonItemId,
        uniformTypeId: uniformType.id,
        sizeId: sel.sizeId,
        quantity: qty,
        isSpecial: false,
      });
    }

    if (!items.length) {
      setIssueFormError('Select at least one assigned uniform type to issue.');
      return;
    }

    // Validate stock per SKU
    const reqTotals = new Map();
    items.forEach((it) => {
      const key = stockSkuKey(it.uniformTypeId, it.sizeId);
      reqTotals.set(key, (reqTotals.get(key) || 0) + it.quantity);
    });
    for (const [key, reqQty] of reqTotals.entries()) {
      const [uId, sId] = key.split('__');
      const avail = getAvailableStock(uId, sId);
      if (reqQty > avail) {
        setIssueFormError(
          `Insufficient stock for ${uniformMap[uId]?.name || 'Item'} (Size ${sizeMap[sId]?.label || ''}). Available: ${avail}, Requested: ${reqQty}.`
        );
        return;
      }
    }

    const res = createIssue({
      employeeId: traineeProfile.employeeId,
      employeeName: traineeProfile.employeeName,
      categoryId: traineeProfile.categoryId,
      issueDate,
      remarks: issueRemarks,
      items,
    });

    if (res?.ok) {
      setIssueModalOpen(false);
      setPage(1);
      if (res.issue) setSlipIssue(res.issue);
    } else if (res?.error) {
      setIssueFormError(res.error);
    }
  };

  const handleAssignIdSubmit = (e) => {
    e.preventDefault();
    if (!assignTarget) return;
    const newId = assignIdInput.trim();
    if (!newId) return;
    const ok = updateIssueEmployeeId(assignTarget.id, newId, {
      updateAllMatching: assignAllMatching,
    });
    if (ok) {
      setAssignTarget(null);
      setAssignIdInput('');
      // Immediately jump to the trainee's full searchable history under the new ID!
      setIdQuery(newId);
      setSearchedId(newId);
      setActiveTab('search');
      setPage(1);
    }
  };

  if (!canView) return <AccessDenied moduleName="Trainee History" />;

  return (
    <div className="space-y-6">
      {/* Top Search Header + Tab Switcher */}
      <div className="surface-card p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <UserSearch className="w-5 h-5 text-brand-700 dark:text-brand-400" />
              Trainee Uniform History
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Search any trainee by ID to inspect their complete uniform issue history or issue additional uniforms immediately.
            </p>
          </div>

          <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-[#1e1a30]">
            <button
              type="button"
              onClick={() => setActiveTab('search')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'search'
                  ? 'bg-white dark:bg-[#2a2444] text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <UserSearch className="w-3.5 h-3.5" />
              Search by ID
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('pending')}
              className={`inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-semibold transition ${
                activeTab === 'pending'
                  ? 'bg-white dark:bg-[#2a2444] text-brand-700 dark:text-brand-300 shadow-sm'
                  : 'text-slate-600 dark:text-slate-400'
              }`}
            >
              <Clock className="w-3.5 h-3.5" />
              Pending ID Lookup
              <Badge variant={pendingEntries.length > 0 ? 'warning' : 'success'}>
                {pendingEntries.length}
              </Badge>
            </button>
          </div>
        </div>

        {activeTab === 'search' ? (
          <form onSubmit={handleSearch} className="flex flex-col sm:flex-row gap-3">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                list="known-trainee-ids"
                value={idQuery}
                onChange={(e) => setIdQuery(e.target.value)}
                placeholder="Enter Trainee ID (e.g. TR-101, 752732)..."
                className="input-base pl-10 pr-9"
              />
              {idQuery && (
                <button
                  type="button"
                  onClick={clearSearch}
                  title="Clear search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
              <datalist id="known-trainee-ids">
                {knownIds.map((k) => (
                  <option key={k.id} value={k.id}>
                    {k.name}
                  </option>
                ))}
              </datalist>
            </div>
            <button type="submit" className="btn-primary sm:w-auto px-6">
              <Search className="w-4 h-4" />
              Search
            </button>
          </form>
        ) : (
          <div className="relative">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={pendingNameQuery}
              onChange={(e) => setPendingNameQuery(e.target.value)}
              placeholder="Search Pending ID trainees by name, category, or ref..."
              className="input-base pl-10"
            />
          </div>
        )}
      </div>

      {/* TAB 1: SEARCH BY ID */}
      {activeTab === 'search' && (
        <>
          {!searchedId ? (
            <div className="surface-card">
              <EmptyState
                icon={UserSearch}
                title="Enter a Trainee ID to View History"
                description={`Search any assigned ID (${knownIds.length} unique trainee IDs recorded) or switch to Pending ID Lookup to assign an ID by name.`}
              />
            </div>
          ) : !traineeProfile ? (
            <div className="surface-card">
              <EmptyState
                icon={AlertCircle}
                title={`No Records Found for "${searchedId}"`}
                description="Verify the Trainee ID, or check Pending ID Lookup if this person received uniforms before getting their permanent ID."
                action={
                  <button
                    type="button"
                    onClick={() => setActiveTab('pending')}
                    className="btn-secondary !text-xs"
                  >
                    <Clock className="w-3.5 h-3.5" />
                    Check Pending ID List
                  </button>
                }
              />
            </div>
          ) : (
            <div className="space-y-6">
              {/* Trainee Profile Summary Card */}
              <div className="surface-card overflow-hidden">
                <div className="p-5 sm:p-6 bg-gradient-to-r from-brand-700 via-brand-600 to-indigo-700 text-white flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start gap-4">
                    <div className="w-12 h-12 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-lg font-extrabold shrink-0">
                      {(traineeProfile.employeeName || '?')
                        .split(' ')
                        .filter(Boolean)
                        .map((p) => p[0])
                        .join('')
                        .slice(0, 2)
                        .toUpperCase() || '?'}
                    </div>
                    <div className="space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <h3 className="text-lg sm:text-xl font-extrabold tracking-tight">
                          {traineeProfile.employeeName}
                        </h3>
                        <span className="px-2.5 py-0.5 rounded-full bg-white/20 text-xs font-mono font-bold">
                          {traineeProfile.employeeId}
                        </span>
                      </div>
                      <p className="text-xs text-brand-100">
                        Category: <strong className="text-white">{traineeProfile.categoryName}</strong>
                      </p>
                    </div>
                  </div>

                  {canIssueCreate && (
                    <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                      <button
                        type="button"
                        onClick={openQuickIssueModal}
                        className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-brand-700 hover:bg-brand-50 font-bold text-xs shadow-lg transition cursor-pointer"
                      >
                        <Plus className="w-4 h-4" />
                        + Issue Uniform
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          navigate('/issue', {
                            state: {
                              prefill: {
                                employeeId: traineeProfile.employeeId,
                                employeeName: traineeProfile.employeeName,
                                categoryId: traineeProfile.categoryId,
                              },
                            },
                          })
                        }
                        title="Open full Issue page with details pre-filled"
                        className="inline-flex items-center gap-1.5 px-3 py-2.5 rounded-xl bg-white/15 hover:bg-white/25 border border-white/25 text-white font-semibold text-xs transition cursor-pointer"
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        Full Issue Form
                      </button>
                    </div>
                  )}
                </div>

                {/* 4 Summary Metrics */}
                <div className="grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-100 dark:divide-[#26213c]">
                  <div className="p-4 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-brand-50 dark:bg-brand-900/30 text-brand-700 dark:text-brand-300 flex items-center justify-center">
                      <FileText className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Issue Transactions
                      </p>
                      <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                        {formatNumber(traineeProfile.totalTransactions)}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 flex items-center justify-center">
                      <Boxes className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Total Uniforms Received
                      </p>
                      <p className="text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">
                        {formatNumber(traineeProfile.totalUniforms)}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-sky-50 dark:bg-sky-950/40 text-sky-700 dark:text-sky-300 flex items-center justify-center">
                      <Calendar className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        First Issue Date
                      </p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {formatDate(traineeProfile.firstIssueDate)}
                      </p>
                    </div>
                  </div>

                  <div className="p-4 flex items-center gap-3">
                    <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 flex items-center justify-center">
                      <Clock className="w-4 h-4" />
                    </div>
                    <div>
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                        Latest Issue Date
                      </p>
                      <p className="text-sm font-bold text-slate-900 dark:text-white">
                        {formatDate(traineeProfile.latestIssueDate)}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {/* Complete Uniform Issue History Table */}
              <div className="surface-card overflow-hidden">
                <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-[#26213c] space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                      Complete Uniform Issue History
                    </h3>
                    <Badge variant="brand">
                      {filteredHistoryRows.length} Record{filteredHistoryRows.length === 1 ? '' : 's'}
                    </Badge>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-2.5">
                    <div className="relative lg:col-span-2">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                      <input
                        type="text"
                        value={tblSearch}
                        onChange={(e) => {
                          setTblSearch(e.target.value);
                          setPage(1);
                        }}
                        placeholder="Search item, type, size, ref..."
                        className="input-base pl-8 !py-1.5 !text-xs"
                      />
                    </div>
                    <select
                      value={commonFilter}
                      onChange={(e) => {
                        setCommonFilter(e.target.value);
                        setUniformFilter('All');
                        setPage(1);
                      }}
                      className="input-base !py-1.5 !text-xs"
                    >
                      <option value="All">All Common Items</option>
                      {historyCommonOptions.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <select
                      value={uniformFilter}
                      onChange={(e) => {
                        setUniformFilter(e.target.value);
                        setPage(1);
                      }}
                      className="input-base !py-1.5 !text-xs"
                    >
                      <option value="All">All Uniform Types</option>
                      {historyUniformOptions.map((u) => (
                        <option key={u.id} value={u.id}>
                          {u.name}
                        </option>
                      ))}
                    </select>
                    <input
                      type="date"
                      value={dateFrom}
                      onChange={(e) => {
                        setDateFrom(e.target.value);
                        setPage(1);
                      }}
                      title="From date"
                      className="input-base !py-1.5 !text-xs"
                    />
                    <input
                      type="date"
                      value={dateTo}
                      onChange={(e) => {
                        setDateTo(e.target.value);
                        setPage(1);
                      }}
                      title="To date"
                      className="input-base !py-1.5 !text-xs"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-end gap-2 text-xs">
                    <ArrowUpDown className="w-3.5 h-3.5 text-slate-400" />
                    <span className="text-slate-500">Sort:</span>
                    <select
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value)}
                      className="rounded-lg border border-slate-200 dark:border-[#322c4a] bg-white dark:bg-[#120f1f] px-2.5 py-1 text-xs"
                    >
                      <option value="date_desc">Issue Date (Newest First)</option>
                      <option value="date_asc">Issue Date (Oldest First)</option>
                      <option value="common">Common Uniform Item (A–Z)</option>
                      <option value="uniform">Uniform Type (A–Z)</option>
                      <option value="qty_desc">Quantity (High–Low)</option>
                      <option value="qty_asc">Quantity (Low–High)</option>
                    </select>
                  </div>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead className="table-header">
                      <tr>
                        <th className="px-4 py-3 text-center w-14">S.No</th>
                        <th className="px-4 py-3 text-left">Issue Date</th>
                        <th className="px-4 py-3 text-left">Common Uniform Item</th>
                        <th className="px-4 py-3 text-left">Uniform Type</th>
                        <th className="px-4 py-3 text-center">Size</th>
                        <th className="px-4 py-3 text-right">Quantity</th>
                        <th className="px-4 py-3 text-left">Issue Reference</th>
                        <th className="px-4 py-3 text-left">Issued By</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 dark:divide-[#26213c]">
                      {pagedHistory.length ? (
                        pagedHistory.map((row, idx) => (
                          <tr
                            key={row.rowKey}
                            className="hover:bg-slate-50/70 dark:hover:bg-[#1e1a30]/50"
                          >
                            <td className="px-4 py-3 text-center text-slate-400">
                              {(page - 1) * pageSize + idx + 1}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-slate-600 dark:text-slate-300">
                              {formatDate(row.issueDate)}
                            </td>
                            <td className="px-4 py-3">
                              <Badge variant="brand">{row.commonItemName}</Badge>
                            </td>
                            <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                              {row.uniformTypeName}
                              {row.isSpecial && (
                                <Badge variant="warning" className="ml-2">
                                  Special
                                </Badge>
                              )}
                            </td>
                            <td className="px-4 py-3 text-center">
                              <Badge>{row.sizeLabel}</Badge>
                            </td>
                            <td className="px-4 py-3 text-right font-bold text-brand-700 dark:text-brand-300 tabular-nums">
                              {row.quantity}
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap">
                              <button
                                type="button"
                                onClick={() => setSlipIssue(row.issueObj)}
                                className="font-mono font-semibold text-brand-700 dark:text-brand-300 hover:underline"
                              >
                                {row.refNo}
                              </button>
                            </td>
                            <td className="px-4 py-3 whitespace-nowrap text-slate-600 dark:text-slate-300">
                              {row.issuedBy}
                            </td>
                          </tr>
                        ))
                      ) : (
                        <tr>
                          <td colSpan={8}>
                            <EmptyState
                              icon={FileText}
                              title="No matching history rows"
                              description="Try adjusting your date or uniform filters."
                            />
                          </td>
                        </tr>
                      )}
                    </tbody>
                  </table>
                </div>

                <Pagination
                  page={page}
                  pageSize={pageSize}
                  totalItems={filteredHistoryRows.length}
                  onPageChange={setPage}
                  onPageSizeChange={(n) => {
                    setPageSize(n);
                    setPage(1);
                  }}
                />
              </div>
            </div>
          )}
        </>
      )}

      {/* TAB 2: PENDING ID LOOKUP */}
      {activeTab === 'pending' && (
        <div className="surface-card overflow-hidden">
          <div className="p-4 sm:p-5 border-b border-slate-100 dark:border-[#26213c] flex flex-wrap items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                Pending ID Entries
              </h3>
              <p className="text-xs text-slate-500">
                Assign a permanent Trainee ID to associate all previous pending transactions with that ID.
              </p>
            </div>
            <Badge variant={pendingEntries.length > 0 ? 'warning' : 'success'}>
              {pendingEntries.length} Pending
            </Badge>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="table-header">
                <tr>
                  <th className="px-4 py-3 text-center w-14">S.No</th>
                  <th className="px-4 py-3 text-left">Name</th>
                  <th className="px-4 py-3 text-left">Category</th>
                  <th className="px-4 py-3 text-left">Issue Reference</th>
                  <th className="px-4 py-3 text-left">Issue Date</th>
                  <th className="px-4 py-3 text-center">Status</th>
                  <th className="px-4 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#26213c]">
                {pendingEntries.length ? (
                  pendingEntries.map((iss, idx) => (
                    <tr key={iss.id} className="hover:bg-amber-50/30 dark:hover:bg-amber-950/10">
                      <td className="px-4 py-3 text-center text-slate-400">{idx + 1}</td>
                      <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white">
                        {iss.employeeName}
                      </td>
                      <td className="px-4 py-3">
                        <Badge variant="brand">{categoryMap[iss.categoryId]?.name || '—'}</Badge>
                      </td>
                      <td className="px-4 py-3 font-mono text-slate-500">{iss.refNo}</td>
                      <td className="px-4 py-3 whitespace-nowrap text-slate-600 dark:text-slate-300">
                        {formatDate(iss.issueDate)}
                      </td>
                      <td className="px-4 py-3 text-center">
                        <Badge variant="warning">Pending ID</Badge>
                      </td>
                      <td className="px-4 py-3 text-right">
                        {canIssueEdit && (
                          <button
                            type="button"
                            onClick={() => {
                              setAssignTarget(iss);
                              setAssignIdInput('');
                              setAssignAllMatching(true);
                            }}
                            className="btn-primary !py-1 !px-3 !text-[11px]"
                          >
                            <UserPlus className="w-3.5 h-3.5" /> Update ID
                          </button>
                        )}
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={7}>
                      <EmptyState
                        icon={CheckCircle2}
                        title="No Pending ID Records"
                        description="All trainees have permanent IDs assigned."
                      />
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Pre-filled + Issue Uniform Modal */}
      <Modal
        open={issueModalOpen}
        onClose={() => setIssueModalOpen(false)}
        title="Issue Uniform"
        subtitle="Trainee details are pre-populated from the selected profile. Uniform types follow this category's configuration."
        size="lg"
        footer={
          <>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => setIssueModalOpen(false)}
            >
              Cancel
            </button>
            <button type="submit" form="trainee-quick-issue-form" className="btn-primary">
              Confirm & Issue Uniform
            </button>
          </>
        }
      >
        {traineeProfile && (
          <form id="trainee-quick-issue-form" onSubmit={handleQuickIssueSubmit} className="space-y-4">
            {issueFormError && (
              <div className="flex items-center gap-2 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{issueFormError}</span>
              </div>
            )}

            {/* Read-only auto-populated Trainee Details */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3.5 rounded-2xl bg-brand-50/50 dark:bg-brand-900/20 border border-brand-200/70 dark:border-brand-800/40 text-xs">
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 block">
                  Trainee ID
                </span>
                <strong className="font-mono text-brand-700 dark:text-brand-300">
                  {traineeProfile.employeeId}
                </strong>
              </div>
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 block">
                  Trainee Name
                </span>
                <strong className="text-slate-900 dark:text-white">
                  {traineeProfile.employeeName}
                </strong>
              </div>
              <div>
                <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-500 block">
                  Category
                </span>
                <Badge variant="brand" className="mt-0.5">
                  {traineeProfile.categoryName}
                </Badge>
              </div>
            </div>

            {assignedForTrainee.length === 0 ? (
              <div className="p-4 rounded-xl border border-dashed border-amber-300 bg-amber-50/60 dark:bg-amber-950/20 text-xs text-amber-800 dark:text-amber-300">
                No uniform types are assigned to <strong>{traineeProfile.categoryName}</strong>. Assign them in Admin Panel first.
              </div>
            ) : (
              <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-[#2e2948]">
                <table className="w-full text-xs">
                  <thead className="table-header">
                    <tr>
                      <th className="px-3 py-2.5 text-center w-14">Pick</th>
                      <th className="px-3 py-2.5 text-left">Common Item</th>
                      <th className="px-3 py-2.5 text-left">Assigned Uniform Type</th>
                      <th className="px-3 py-2.5 text-left w-36">Size</th>
                      <th className="px-3 py-2.5 text-left w-24">Qty</th>
                      <th className="px-3 py-2.5 text-center w-28">Available</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#26213c]">
                    {assignedForTrainee.map(({ uniformType, commonItem }) => {
                      const sel = selections[uniformType.id] || {
                        selected: false,
                        sizeId: '',
                        quantity: 1,
                      };
                      const sizes = getSizesForUniform(uniformType.id);
                      const avail = getAvailableStock(uniformType.id, sel.sizeId);
                      const over = sel.selected && Number(sel.quantity) > avail;
                      return (
                        <tr
                          key={uniformType.id}
                          className={sel.selected ? 'bg-brand-50/40 dark:bg-brand-900/15' : ''}
                        >
                          <td className="px-3 py-2.5 text-center">
                            <input
                              type="checkbox"
                              checked={Boolean(sel.selected)}
                              onChange={() =>
                                setSelections((prev) => ({
                                  ...prev,
                                  [uniformType.id]: {
                                    ...prev[uniformType.id],
                                    selected: !prev[uniformType.id]?.selected,
                                  },
                                }))
                              }
                              className="w-4 h-4 rounded border-slate-300 text-brand-700 cursor-pointer"
                            />
                          </td>
                          <td className="px-3 py-2.5">
                            <Badge>{commonItem?.name || '—'}</Badge>
                          </td>
                          <td className="px-3 py-2.5 font-semibold text-slate-900 dark:text-white">
                            {uniformType.name}
                          </td>
                          <td className="px-3 py-2.5">
                            <select
                              disabled={!sel.selected}
                              value={sel.sizeId}
                              onChange={(e) =>
                                setSelections((prev) => ({
                                  ...prev,
                                  [uniformType.id]: {
                                    ...prev[uniformType.id],
                                    sizeId: e.target.value,
                                  },
                                }))
                              }
                              className="input-base !py-1 !text-xs disabled:opacity-45"
                            >
                              {sizes.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          </td>
                          <td className="px-3 py-2.5">
                            <input
                              type="number"
                              min={1}
                              disabled={!sel.selected}
                              value={sel.quantity}
                              onChange={(e) =>
                                setSelections((prev) => ({
                                  ...prev,
                                  [uniformType.id]: {
                                    ...prev[uniformType.id],
                                    quantity: e.target.value,
                                  },
                                }))
                              }
                              className={`input-base !py-1 !text-xs disabled:opacity-45 ${
                                over ? '!border-rose-500' : ''
                              }`}
                            />
                          </td>
                          <td className="px-3 py-2.5 text-center">
                            <Badge variant={avail === 0 || over ? 'danger' : 'success'}>
                              {avail}
                            </Badge>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold mb-1">Issue Date *</label>
                <input
                  type="date"
                  required
                  value={issueDate}
                  onChange={(e) => setIssueDate(e.target.value)}
                  className="input-base !py-1.5 !text-xs"
                />
              </div>
              <div>
                <label className="block text-xs font-semibold mb-1">Remarks (Optional)</label>
                <input
                  type="text"
                  value={issueRemarks}
                  onChange={(e) => setIssueRemarks(e.target.value)}
                  placeholder="e.g. Replacement / Additional issue"
                  className="input-base !py-1.5 !text-xs"
                />
              </div>
            </div>
          </form>
        )}
      </Modal>

      {/* Assign ID Modal (for Pending ID Lookup) */}
      <Modal
        open={Boolean(assignTarget)}
        onClose={() => setAssignTarget(null)}
        title="Assign Permanent Trainee ID"
        subtitle={
          assignTarget
            ? `${assignTarget.employeeName} · ${categoryMap[assignTarget.categoryId]?.name || ''}`
            : ''
        }
        size="sm"
        footer={
          <>
            <button type="button" className="btn-secondary" onClick={() => setAssignTarget(null)}>
              Cancel
            </button>
            <button type="submit" form="history-assign-id-form" className="btn-primary">
              Save ID & View History
            </button>
          </>
        }
      >
        <form id="history-assign-id-form" onSubmit={handleAssignIdSubmit} className="space-y-3">
          <div>
            <label className="block text-xs font-semibold mb-1.5">Permanent Trainee ID *</label>
            <input
              type="text"
              required
              autoFocus
              value={assignIdInput}
              onChange={(e) => setAssignIdInput(e.target.value)}
              placeholder="e.g. TR-1042"
              className="input-base"
            />
          </div>
          {matchingPendingCount > 1 && (
            <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-300 bg-brand-50/50 dark:bg-brand-900/20 p-2.5 rounded-xl border border-brand-200/70 dark:border-brand-800/40 cursor-pointer">
              <input
                type="checkbox"
                checked={assignAllMatching}
                onChange={(e) => setAssignAllMatching(e.target.checked)}
                className="mt-0.5 rounded border-slate-300 text-brand-700"
              />
              <span>
                Also update all <strong>{matchingPendingCount}</strong> pending issue transactions matching{' '}
                <strong>{assignTarget?.employeeName}</strong> (no duplicates created).
              </span>
            </label>
          )}
          <p className="text-[11px] text-slate-500">
            All associated transactions will immediately become searchable under this ID in Trainee History.
          </p>
        </form>
      </Modal>

      <IssueSlipModal issue={slipIssue} onClose={() => setSlipIssue(null)} />
    </div>
  );
}
