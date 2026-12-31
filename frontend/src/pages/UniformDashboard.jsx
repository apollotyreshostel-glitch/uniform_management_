import React, { useMemo, useState } from 'react';
import {
  Truck,
  Boxes,
  Send,
  Download,
  Layers,
  LayoutGrid,
  Table2,
  Search,
  ShieldCheck,
  AlertTriangle,
  PackageX,
  Shirt,
  Sparkles,
  CheckCircle2,
} from 'lucide-react';
import {
  ResponsiveContainer,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { useApp } from '../context/AppContext';
import { usePermissions } from '../hooks/usePermissions';
import { Badge, EmptyState } from '../components/ui/Primitives';
import { AccessDenied } from '../components/ui/Feedback';
import { exportUniformDashboardPPT } from '../services/pptService';
import { formatNumber } from '../utils/formatters';

const HEALTH_COLORS = {
  healthy: '#10b981',
  low: '#f59e0b',
  out: '#f43f5e',
};

function getSkuHealth(current, minStock) {
  if (current <= 0) return 'out';
  if (current <= minStock) return 'low';
  return 'healthy';
}

function getSizeChipClasses(health, mode = 'current') {
  if (mode === 'arrived') {
    return 'bg-emerald-50/90 text-emerald-800 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50';
  }
  if (mode === 'issued') {
    return 'bg-sky-50/90 text-sky-800 border-sky-200/80 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800/50';
  }
  if (health === 'out') {
    return 'bg-rose-50 text-rose-700 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800/60';
  }
  if (health === 'low') {
    return 'bg-amber-50 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800/60';
  }
  return 'bg-emerald-50/80 text-emerald-800 border-emerald-200/80 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800/50';
}

export function UniformDashboardPage() {
  const {
    state,
    inventoryLedger,
    commonItemMap,
    sizeMap,
    getCategoryAssignments,
    notify,
  } = useApp();
  const { canView, canExport } = usePermissions('uniformDashboard');

  const [exporting, setExporting] = useState(false);
  const [activeSlideTab, setActiveSlideTab] = useState('all'); // all | arrived | current | issued
  const [viewMode, setViewMode] = useState('cards'); // cards | matrix
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedCommonItem, setSelectedCommonItem] = useState('all');
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');

  const primaryColor = state.settings.primaryColor || '#7c3aed';
  const isDark = state.settings.darkMode;
  const axisColor = isDark ? '#94a3b8' : '#64748b';
  const gridColor = isDark ? '#2a2540' : '#f1f5f9';
  const tooltipStyle = {
    backgroundColor: isDark ? '#1c1830' : '#ffffff',
    border: `1px solid ${isDark ? '#322c4a' : '#e2e8f0'}`,
    borderRadius: '12px',
    fontSize: '12px',
    boxShadow: '0 10px 25px -5px rgba(15, 23, 42, 0.12)',
  };

  // Build matrix rows per Uniform Type (grouped under Common Item) with size-wise metrics + health
  const uniformMatrixRows = useMemo(() => {
    const ledgerByKey = new Map(
      inventoryLedger.map((r) => [`${r.uniformTypeId}__${r.sizeId}`, r])
    );

    return state.uniformTypes
      .map((uni) => {
        const commonItemName = commonItemMap[uni.commonItemId]?.name || 'Other';
        const sizes = (uni.sizeIds || [])
          .map((sId) => sizeMap[sId])
          .filter(Boolean)
          .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
          .map((sz) => {
            const rec = ledgerByKey.get(`${uni.id}__${sz.id}`);
            const arrived = rec?.arrivedStock || 0;
            const current = rec?.availableStock || 0;
            const issued = rec?.issuedStock || 0;
            const minStock = Number(rec?.minStock ?? uni.minStock ?? 10);
            const health = getSkuHealth(current, minStock);
            return {
              sizeId: sz.id,
              label: sz.label,
              arrived,
              current,
              issued,
              minStock,
              health,
            };
          });

        const lowCount = sizes.filter((s) => s.health === 'low').length;
        const outCount = sizes.filter((s) => s.health === 'out').length;
        const healthyCount = sizes.filter((s) => s.health === 'healthy').length;
        const overallHealth = outCount > 0 ? 'out' : lowCount > 0 ? 'low' : 'healthy';

        return {
          uniformTypeId: uni.id,
          commonItemId: uni.commonItemId,
          commonItemName,
          uniformTypeName: uni.name,
          sizes,
          lowCount,
          outCount,
          healthyCount,
          overallHealth,
          totalArrived: sizes.reduce((s, x) => s + x.arrived, 0),
          totalCurrent: sizes.reduce((s, x) => s + x.current, 0),
          totalIssued: sizes.reduce((s, x) => s + x.issued, 0),
        };
      })
      .sort((a, b) => {
        if (a.commonItemName !== b.commonItemName) {
          return a.commonItemName.localeCompare(b.commonItemName);
        }
        return a.uniformTypeName.localeCompare(b.uniformTypeName);
      });
  }, [state.uniformTypes, inventoryLedger, commonItemMap, sizeMap]);

  // Grand totals & SKU health breakdown
  const totals = useMemo(() => {
    let healthySkus = 0;
    let lowSkus = 0;
    let outSkus = 0;
    uniformMatrixRows.forEach((r) => {
      healthySkus += r.healthyCount;
      lowSkus += r.lowCount;
      outSkus += r.outCount;
    });
    const arrived = uniformMatrixRows.reduce((s, r) => s + r.totalArrived, 0);
    const current = uniformMatrixRows.reduce((s, r) => s + r.totalCurrent, 0);
    const issued = uniformMatrixRows.reduce((s, r) => s + r.totalIssued, 0);
    const totalSkus = healthySkus + lowSkus + outSkus;
    const totalPool = current + issued;
    const issueRate = totalPool > 0 ? Math.round((issued / totalPool) * 100) : 0;
    const availRate = totalPool > 0 ? Math.round((current / totalPool) * 100) : 0;
    const healthRate = totalSkus > 0 ? Math.round((healthySkus / totalSkus) * 100) : 0;

    return {
      arrived,
      current,
      issued,
      commonItems: state.commonItems.length,
      uniformTypes: state.uniformTypes.length,
      totalSkus,
      healthySkus,
      lowSkus,
      outSkus,
      issueRate,
      availRate,
      healthRate,
    };
  }, [uniformMatrixRows, state.commonItems.length, state.uniformTypes.length]);

  const healthChartData = useMemo(
    () =>
      [
        { name: 'Healthy', value: totals.healthySkus, color: HEALTH_COLORS.healthy },
        { name: 'Low Stock', value: totals.lowSkus, color: HEALTH_COLORS.low },
        { name: 'Out of Stock', value: totals.outSkus, color: HEALTH_COLORS.out },
      ].filter((d) => d.value > 0),
    [totals.healthySkus, totals.lowSkus, totals.outSkus]
  );

  // Filtered matrix rows for display
  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return uniformMatrixRows.filter((row) => {
      if (selectedCommonItem !== 'all' && row.commonItemId !== selectedCommonItem) {
        return false;
      }
      if (!q) return true;
      return (
        row.uniformTypeName.toLowerCase().includes(q) ||
        row.commonItemName.toLowerCase().includes(q) ||
        row.sizes.some((s) => s.label.toLowerCase().includes(q))
      );
    });
  }, [uniformMatrixRows, searchTerm, selectedCommonItem]);

  // Group filtered rows by Common Item for Card View
  const groupedByCommonItem = useMemo(() => {
    const groups = new Map();
    filteredRows.forEach((row) => {
      if (!groups.has(row.commonItemName)) {
        groups.set(row.commonItemName, {
          name: row.commonItemName,
          rows: [],
          totalArrived: 0,
          totalCurrent: 0,
          totalIssued: 0,
        });
      }
      const g = groups.get(row.commonItemName);
      g.rows.push(row);
      g.totalArrived += row.totalArrived;
      g.totalCurrent += row.totalCurrent;
      g.totalIssued += row.totalIssued;
    });
    return Array.from(groups.values());
  }, [filteredRows]);

  const commonItemOptions = useMemo(() => {
    const seen = new Map();
    uniformMatrixRows.forEach((r) => {
      if (!seen.has(r.commonItemId)) {
        seen.set(r.commonItemId, r.commonItemName);
      }
    });
    return Array.from(seen.entries()).map(([id, name]) => ({ id, name }));
  }, [uniformMatrixRows]);

  // Category-wise inventory sections (one per configured category)
  const categorySections = useMemo(() => {
    const ledgerByKey = new Map(
      inventoryLedger.map((r) => [`${r.uniformTypeId}__${r.sizeId}`, r])
    );

    return state.categories.map((cat) => {
      const assigned = getCategoryAssignments(cat.id);
      const catIssues = state.issues.filter((iss) => iss.categoryId === cat.id);
      const issuedBySku = new Map();
      catIssues.forEach((iss) => {
        (iss.items || []).forEach((it) => {
          const k = `${it.uniformTypeId}__${it.sizeId}`;
          issuedBySku.set(k, (issuedBySku.get(k) || 0) + Number(it.quantity || 0));
        });
      });

      const items = assigned.map(({ uniformType, commonItem }) => {
        const sizes = (uniformType.sizeIds || [])
          .map((sId) => sizeMap[sId])
          .filter(Boolean)
          .sort((a, b) => (a.sortOrder ?? 999) - (b.sortOrder ?? 999))
          .map((sz) => {
            const k = `${uniformType.id}__${sz.id}`;
            const rec = ledgerByKey.get(k);
            const current = rec?.availableStock || 0;
            const minStock = Number(rec?.minStock ?? uniformType.minStock ?? 10);
            return {
              sizeId: sz.id,
              label: sz.label,
              arrived: rec?.arrivedStock || 0,
              current,
              issued: issuedBySku.get(k) || 0,
              health: getSkuHealth(current, minStock),
            };
          });

        return {
          uniformTypeId: uniformType.id,
          commonItemName: commonItem?.name || 'Other',
          uniformTypeName: uniformType.name,
          sizes,
          totalArrived: sizes.reduce((s, x) => s + x.arrived, 0),
          totalCurrent: sizes.reduce((s, x) => s + x.current, 0),
          totalIssued: sizes.reduce((s, x) => s + x.issued, 0),
        };
      });

      return {
        categoryId: cat.id,
        categoryName: cat.name,
        active: cat.active !== false,
        items,
        totalArrived: items.reduce((s, r) => s + r.totalArrived, 0),
        totalCurrent: items.reduce((s, r) => s + r.totalCurrent, 0),
        totalIssued: items.reduce((s, r) => s + r.totalIssued, 0),
      };
    });
  }, [state.categories, state.issues, getCategoryAssignments, inventoryLedger, sizeMap]);

  const visibleCategories = useMemo(() => {
    if (selectedCategoryId === 'all') return categorySections;
    return categorySections.filter((c) => c.categoryId === selectedCategoryId);
  }, [categorySections, selectedCategoryId]);

  const chartData = useMemo(
    () =>
      uniformMatrixRows.map((r) => ({
        name:
          r.uniformTypeName.length > 13
            ? `${r.uniformTypeName.slice(0, 12)}…`
            : r.uniformTypeName,
        fullName: `${r.uniformTypeName} (${r.commonItemName})`,
        Arrived: r.totalArrived,
        Current: r.totalCurrent,
        Issued: r.totalIssued,
      })),
    [uniformMatrixRows]
  );

  const handleDownloadPPT = async () => {
    setExporting(true);
    try {
      await exportUniformDashboardPPT({
        appName: state.settings.appName,
        primaryColor,
        secondaryColor: state.settings.secondaryColor,
        uniformMatrixRows,
        categorySections,
      });
      notify(
        `Uniform Dashboard PPT downloaded with clean paginated slides (${categorySections.length} categories included)`
      );
    } catch (err) {
      console.error(err);
      notify('Failed to export Uniform Dashboard PPT', 'error');
    } finally {
      setExporting(false);
    }
  };

  if (!canView) return <AccessDenied moduleName="Uniform Dashboard" />;

  return (
    <div className="space-y-6">
      {/* Modern Gradient Hero Header */}
      <div className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-brand-700 via-brand-600 to-indigo-700 p-5 sm:p-7 text-white shadow-elevated">
        <div className="pointer-events-none absolute -top-20 -right-16 w-72 h-72 rounded-full bg-white/10 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-24 left-1/4 w-64 h-64 rounded-full bg-indigo-400/20 blur-3xl" />

        <div className="relative flex flex-col lg:flex-row lg:items-center lg:justify-between gap-5">
          <div className="space-y-2.5 max-w-2xl">
            <div className="inline-flex items-center gap-1.5 rounded-full bg-white/15 backdrop-blur-sm border border-white/20 px-3 py-1 text-[11px] font-semibold tracking-wide">
              <Sparkles className="w-3.5 h-3.5 text-amber-300" />
              Live Inventory Analytics
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight">
              Uniform Inventory Dashboard
            </h1>
            <p className="text-xs sm:text-sm text-brand-100 leading-relaxed">
              Visual stock intelligence across every Common Item, Uniform Type, Size, and Category — ready for one-click presentation export.
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-1">
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-[11px] font-semibold">
                <Layers className="w-3.5 h-3.5 text-brand-200" />
                {totals.commonItems} Common Items
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-[11px] font-semibold">
                <Shirt className="w-3.5 h-3.5 text-brand-200" />
                {totals.uniformTypes} Uniform Types
              </span>
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-white/10 px-3 py-1.5 text-[11px] font-semibold">
                <Boxes className="w-3.5 h-3.5 text-brand-200" />
                {totals.totalSkus} Size SKUs
              </span>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <div className="inline-flex p-1 rounded-xl bg-white/15 backdrop-blur-sm border border-white/20">
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  viewMode === 'cards'
                    ? 'bg-white text-brand-700 shadow-sm'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <LayoutGrid className="w-3.5 h-3.5" />
                Cards
              </button>
              <button
                type="button"
                onClick={() => setViewMode('matrix')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                  viewMode === 'matrix'
                    ? 'bg-white text-brand-700 shadow-sm'
                    : 'text-white/85 hover:text-white'
                }`}
              >
                <Table2 className="w-3.5 h-3.5" />
                Matrix
              </button>
            </div>

            {canExport && (
              <button
                type="button"
                disabled={exporting}
                onClick={handleDownloadPPT}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white text-brand-700 hover:bg-brand-50 font-bold text-xs shadow-lg shadow-brand-950/20 disabled:opacity-60 transition cursor-pointer"
              >
                <Download className="w-4 h-4" />
                {exporting ? 'Generating PPT...' : 'Download Dashboard PPT'}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* 4 Upgraded KPI Cards with Progress Bars */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        {/* Arrived */}
        <div className="surface-card p-5 relative overflow-hidden group hover:shadow-elevated transition-all">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-emerald-500 to-teal-400" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Total Arrived
              </p>
              <p className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatNumber(totals.arrived)}
              </p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
              <Truck className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500">All incoming stock entries</span>
              <span className="font-bold text-emerald-600 dark:text-emerald-400">
                {totals.uniformTypes} types
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-emerald-100 dark:bg-emerald-950/60 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-emerald-500 to-teal-400 transition-all duration-500"
                style={{ width: totals.arrived > 0 ? '100%' : '0%' }}
              />
            </div>
          </div>
        </div>

        {/* Current */}
        <div className="surface-card p-5 relative overflow-hidden group hover:shadow-elevated transition-all">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-brand-600 to-indigo-500" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Current Available
              </p>
              <p className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatNumber(totals.current)}
              </p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-brand-50 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
              <Boxes className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500">Pool remaining to issue</span>
              <span className="font-bold text-brand-700 dark:text-brand-300">
                {totals.availRate}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-brand-100 dark:bg-brand-950/60 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-brand-600 to-indigo-500 transition-all duration-500"
                style={{ width: `${totals.availRate}%` }}
              />
            </div>
          </div>
        </div>

        {/* Issued */}
        <div className="surface-card p-5 relative overflow-hidden group hover:shadow-elevated transition-all">
          <div className="absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-sky-500 to-cyan-400" />
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Total Issued
              </p>
              <p className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white mt-1 tabular-nums">
                {formatNumber(totals.issued)}
              </p>
            </div>
            <div className="w-11 h-11 rounded-2xl bg-sky-50 dark:bg-sky-950/50 text-sky-600 dark:text-sky-400 flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform">
              <Send className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-4 space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="text-slate-500">Utilization of total pool</span>
              <span className="font-bold text-sky-600 dark:text-sky-400">
                {totals.issueRate}%
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-sky-100 dark:bg-sky-950/60 overflow-hidden">
              <div
                className="h-full rounded-full bg-gradient-to-r from-sky-500 to-cyan-400 transition-all duration-500"
                style={{ width: `${totals.issueRate}%` }}
              />
            </div>
          </div>
        </div>

        {/* Stock Health */}
        <div className="surface-card p-5 relative overflow-hidden group hover:shadow-elevated transition-all">
          <div
            className={`absolute inset-x-0 top-0 h-1 ${
              totals.outSkus > 0
                ? 'bg-gradient-to-r from-rose-500 to-amber-500'
                : totals.lowSkus > 0
                ? 'bg-gradient-to-r from-amber-500 to-yellow-400'
                : 'bg-gradient-to-r from-emerald-500 to-brand-500'
            }`}
          />
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
                Stock Health
              </p>
              <p className="text-3xl font-extrabold tracking-tight text-slate-900 dark:text-white mt-1 tabular-nums">
                {totals.healthRate}%
              </p>
            </div>
            <div
              className={`w-11 h-11 rounded-2xl flex items-center justify-center shrink-0 group-hover:scale-105 transition-transform ${
                totals.outSkus > 0
                  ? 'bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-400'
                  : totals.lowSkus > 0
                  ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-600 dark:text-amber-400'
                  : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 dark:text-emerald-400'
              }`}
            >
              {totals.outSkus > 0 ? (
                <PackageX className="w-5 h-5" />
              ) : totals.lowSkus > 0 ? (
                <AlertTriangle className="w-5 h-5" />
              ) : (
                <ShieldCheck className="w-5 h-5" />
              )}
            </div>
          </div>
          <div className="mt-4 flex items-center justify-between gap-1.5 text-[11px] font-semibold">
            <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
              {totals.healthySkus} OK
            </span>
            <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
              <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
              {totals.lowSkus} Low
            </span>
            <span className="inline-flex items-center gap-1 text-rose-600 dark:text-rose-400">
              <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
              {totals.outSkus} Out
            </span>
          </div>
          <div className="mt-1.5 h-1.5 w-full rounded-full bg-slate-100 dark:bg-[#26213c] overflow-hidden flex">
            {totals.totalSkus > 0 && (
              <>
                <div
                  className="h-full bg-emerald-500"
                  style={{ width: `${(totals.healthySkus / totals.totalSkus) * 100}%` }}
                />
                <div
                  className="h-full bg-amber-500"
                  style={{ width: `${(totals.lowSkus / totals.totalSkus) * 100}%` }}
                />
                <div
                  className="h-full bg-rose-500"
                  style={{ width: `${(totals.outSkus / totals.totalSkus) * 100}%` }}
                />
              </>
            )}
          </div>
        </div>
      </div>

      {/* Empty State if no uniform types exist */}
      {uniformMatrixRows.length === 0 ? (
        <div className="surface-card">
          <EmptyState
            icon={Shirt}
            title="No Uniform Types Configured Yet"
            description="Add Common Items, Uniform Types, and Sizes in Admin Panel, or import stock via Excel on the Stock page to populate your visual dashboard."
          />
        </div>
      ) : (
        <>
          {/* Analytics Chart Row: Grouped Bar + Stock Health Donut */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
            <div className="surface-card p-5 lg:col-span-2 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
                <div>
                  <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                    Arrived vs Current vs Issued
                  </h3>
                  <p className="text-xs text-slate-500">
                    Consolidated inventory volume per Uniform Type
                  </p>
                </div>
                <div className="flex items-center gap-3 text-[11px] font-medium text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-emerald-500" />
                    Arrived
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: primaryColor }} />
                    Current
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-sm bg-sky-500" />
                    Issued
                  </span>
                </div>
              </div>
              <div className="h-72 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={chartData}
                    margin={{ top: 8, right: 8, left: -14, bottom: 8 }}
                    barGap={3}
                  >
                    <CartesianGrid strokeDasharray="3 3" stroke={gridColor} vertical={false} />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: axisColor, fontSize: 10 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <YAxis
                      tick={{ fill: axisColor, fontSize: 11 }}
                      axisLine={false}
                      tickLine={false}
                    />
                    <Tooltip
                      contentStyle={tooltipStyle}
                      labelFormatter={(_, payload) =>
                        payload?.[0]?.payload?.fullName || ''
                      }
                    />
                    <Legend wrapperStyle={{ fontSize: 11, paddingTop: 6 }} />
                    <Bar dataKey="Arrived" fill="#10b981" radius={[5, 5, 0, 0]} maxBarSize={22} />
                    <Bar dataKey="Current" fill={primaryColor} radius={[5, 5, 0, 0]} maxBarSize={22} />
                    <Bar dataKey="Issued" fill="#0ea5e9" radius={[5, 5, 0, 0]} maxBarSize={22} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>

            <div className="surface-card p-5 flex flex-col">
              <div className="mb-3">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white">
                  SKU Stock Health
                </h3>
                <p className="text-xs text-slate-500">
                  Distribution across {totals.totalSkus} size SKUs
                </p>
              </div>
              <div className="relative h-56 w-full flex-1">
                <ResponsiveContainer width="100%" height="100%">
                  <PieChart>
                    <Pie
                      data={healthChartData.length ? healthChartData : [{ name: 'No Data', value: 1, color: '#cbd5e1' }]}
                      dataKey="value"
                      nameKey="name"
                      cx="50%"
                      cy="50%"
                      innerRadius={56}
                      outerRadius={82}
                      paddingAngle={3}
                      stroke="none"
                    >
                      {(healthChartData.length ? healthChartData : [{ color: '#cbd5e1' }]).map(
                        (entry, idx) => (
                          <Cell key={idx} fill={entry.color} />
                        )
                      )}
                    </Pie>
                    <Tooltip contentStyle={tooltipStyle} />
                  </PieChart>
                </ResponsiveContainer>
                <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
                  <span className="text-2xl font-extrabold text-slate-900 dark:text-white tabular-nums">
                    {totals.totalSkus}
                  </span>
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Total SKUs
                  </span>
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 pt-3 border-t border-slate-100 dark:border-[#26213c]">
                {[
                  { label: 'Healthy', count: totals.healthySkus, color: 'bg-emerald-500', text: 'text-emerald-700 dark:text-emerald-400' },
                  { label: 'Low', count: totals.lowSkus, color: 'bg-amber-500', text: 'text-amber-700 dark:text-amber-400' },
                  { label: 'Out', count: totals.outSkus, color: 'bg-rose-500', text: 'text-rose-700 dark:text-rose-400' },
                ].map((item) => (
                  <div
                    key={item.label}
                    className="rounded-xl bg-slate-50 dark:bg-[#1e1a30] px-2.5 py-2 text-center"
                  >
                    <div className="inline-flex items-center gap-1 text-[10px] font-semibold text-slate-500">
                      <span className={`w-1.5 h-1.5 rounded-full ${item.color}`} />
                      {item.label}
                    </div>
                    <p className={`text-sm font-extrabold tabular-nums mt-0.5 ${item.text}`}>
                      {item.count}
                    </p>
                  </div>
                ))}
              </div>
            </div>
          </div>

          {/* Interactive Filter & Metric Toolbar */}
          <div className="surface-card p-3.5 sm:p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex p-1 rounded-xl bg-slate-100 dark:bg-[#1e1a30]">
                {[
                  { id: 'all', label: 'All Metrics' },
                  { id: 'arrived', label: 'Arrived' },
                  { id: 'current', label: 'Current' },
                  { id: 'issued', label: 'Issued' },
                ].map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setActiveSlideTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
                      activeSlideTab === t.id
                        ? 'bg-white dark:bg-[#2a2444] text-brand-700 dark:text-brand-300 shadow-sm'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white'
                    }`}
                  >
                    {t.label}
                  </button>
                ))}
              </div>

              {commonItemOptions.length > 1 && (
                <div className="flex flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setSelectedCommonItem('all')}
                    className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                      selectedCommonItem === 'all'
                        ? 'bg-brand-600 text-white border-brand-600'
                        : 'bg-white dark:bg-[#1a162b] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#322c4a] hover:border-brand-300'
                    }`}
                  >
                    All Items
                  </button>
                  {commonItemOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setSelectedCommonItem(opt.id)}
                      className={`px-2.5 py-1 rounded-full text-[11px] font-semibold border transition cursor-pointer ${
                        selectedCommonItem === opt.id
                          ? 'bg-brand-600 text-white border-brand-600'
                          : 'bg-white dark:bg-[#1a162b] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#322c4a] hover:border-brand-300'
                      }`}
                    >
                      {opt.name}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="relative w-full md:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Search type or size..."
                className="w-full pl-8 pr-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-[#322c4a] bg-slate-50/70 dark:bg-[#120f1f] text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500/30"
              />
            </div>
          </div>

          {/* CARD VIEW (Default) vs COMPACT MATRIX VIEW */}
          {filteredRows.length === 0 ? (
            <div className="surface-card">
              <EmptyState
                icon={Search}
                title="No matching uniform types"
                description="Try clearing your search term or selecting All Items."
              />
            </div>
          ) : viewMode === 'cards' ? (
            <div className="space-y-6">
              {groupedByCommonItem.map((group) => (
                <div key={group.name} className="space-y-3">
                  {/* Common Item Group Header */}
                  <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                    <div className="flex items-center gap-2.5">
                      <div className="w-8 h-8 rounded-xl bg-brand-100 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300 flex items-center justify-center">
                        <Shirt className="w-4 h-4" />
                      </div>
                      <div>
                        <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                          {group.name}
                          <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 dark:bg-[#231e3a] text-slate-500 dark:text-slate-300">
                            {group.rows.length} {group.rows.length === 1 ? 'Type' : 'Types'}
                          </span>
                        </h3>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 text-[11px] font-semibold">
                      <span className="px-2.5 py-1 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                        Arr: {formatNumber(group.totalArrived)}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
                        Cur: {formatNumber(group.totalCurrent)}
                      </span>
                      <span className="px-2.5 py-1 rounded-lg bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">
                        Iss: {formatNumber(group.totalIssued)}
                      </span>
                    </div>
                  </div>

                  {/* Uniform Type Cards Grid */}
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                    {group.rows.map((row) => {
                      const pool = row.totalCurrent + row.totalIssued;
                      const availPct = pool > 0 ? Math.round((row.totalCurrent / pool) * 100) : 0;

                      return (
                        <div
                          key={row.uniformTypeId}
                          className="surface-card p-5 flex flex-col gap-4 hover:shadow-elevated hover:border-brand-300/80 dark:hover:border-brand-600/50 transition-all"
                        >
                          {/* Card Header */}
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <span className="text-[10px] font-bold uppercase tracking-wider text-brand-600 dark:text-brand-400">
                                {row.commonItemName}
                              </span>
                              <h4 className="text-base font-bold text-slate-900 dark:text-white truncate mt-0.5">
                                {row.uniformTypeName}
                              </h4>
                            </div>
                            <Badge
                              variant={
                                row.overallHealth === 'out'
                                  ? 'danger'
                                  : row.overallHealth === 'low'
                                  ? 'warning'
                                  : 'success'
                              }
                            >
                              {row.overallHealth === 'out' ? (
                                <PackageX className="w-3 h-3" />
                              ) : row.overallHealth === 'low' ? (
                                <AlertTriangle className="w-3 h-3" />
                              ) : (
                                <CheckCircle2 className="w-3 h-3" />
                              )}
                              {row.overallHealth === 'out'
                                ? `${row.outCount} Out`
                                : row.overallHealth === 'low'
                                ? `${row.lowCount} Low`
                                : 'Healthy'}
                            </Badge>
                          </div>

                          {/* Mini Metric Tiles */}
                          <div className="grid grid-cols-3 gap-2">
                            <div
                              className={`rounded-xl p-2.5 text-center border transition ${
                                activeSlideTab === 'arrived'
                                  ? 'bg-emerald-50 border-emerald-300 dark:bg-emerald-950/50 dark:border-emerald-700 ring-2 ring-emerald-500/20'
                                  : 'bg-slate-50/80 border-slate-100 dark:bg-[#1d1930] dark:border-[#2a2444]'
                              }`}
                            >
                              <p className="text-[10px] font-semibold text-emerald-700 dark:text-emerald-400">
                                Arrived
                              </p>
                              <p className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                                {formatNumber(row.totalArrived)}
                              </p>
                            </div>
                            <div
                              className={`rounded-xl p-2.5 text-center border transition ${
                                activeSlideTab === 'current' || activeSlideTab === 'all'
                                  ? 'bg-brand-50/80 border-brand-200 dark:bg-brand-900/30 dark:border-brand-700/60 ring-2 ring-brand-500/15'
                                  : 'bg-slate-50/80 border-slate-100 dark:bg-[#1d1930] dark:border-[#2a2444]'
                              }`}
                            >
                              <p className="text-[10px] font-semibold text-brand-700 dark:text-brand-300">
                                Current
                              </p>
                              <p className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                                {formatNumber(row.totalCurrent)}
                              </p>
                            </div>
                            <div
                              className={`rounded-xl p-2.5 text-center border transition ${
                                activeSlideTab === 'issued'
                                  ? 'bg-sky-50 border-sky-300 dark:bg-sky-950/50 dark:border-sky-700 ring-2 ring-sky-500/20'
                                  : 'bg-slate-50/80 border-slate-100 dark:bg-[#1d1930] dark:border-[#2a2444]'
                              }`}
                            >
                              <p className="text-[10px] font-semibold text-sky-700 dark:text-sky-400">
                                Issued
                              </p>
                              <p className="text-sm font-extrabold text-slate-900 dark:text-white tabular-nums mt-0.5">
                                {formatNumber(row.totalIssued)}
                              </p>
                            </div>
                          </div>

                          {/* Stock Availability Progress Bar */}
                          <div className="space-y-1">
                            <div className="flex items-center justify-between text-[10px] font-semibold text-slate-500">
                              <span>Availability Ratio</span>
                              <span className="text-slate-700 dark:text-slate-300">
                                {availPct}% remaining
                              </span>
                            </div>
                            <div className="h-2 w-full rounded-full bg-slate-100 dark:bg-[#26213c] overflow-hidden flex">
                              <div
                                className="h-full bg-gradient-to-r from-brand-600 to-indigo-500 transition-all duration-500"
                                style={{ width: `${availPct}%` }}
                              />
                              <div
                                className="h-full bg-sky-400/70 transition-all duration-500"
                                style={{ width: `${pool > 0 ? 100 - availPct : 0}%` }}
                              />
                            </div>
                          </div>

                          {/* Size-Wise Heatmap Pills */}
                          <div className="pt-2 border-t border-slate-100 dark:border-[#26213c]">
                            <p className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                              Size-Wise{' '}
                              {activeSlideTab === 'arrived'
                                ? 'Arrived'
                                : activeSlideTab === 'issued'
                                ? 'Issued'
                                : activeSlideTab === 'current'
                                ? 'Available'
                                : 'Stock (Cur · Arr · Iss)'}
                            </p>
                            {row.sizes.length === 0 ? (
                              <span className="text-[11px] text-slate-400">No sizes assigned</span>
                            ) : activeSlideTab === 'all' ? (
                              <div className="flex flex-wrap gap-1.5">
                                {row.sizes.map((sz) => (
                                  <div
                                    key={sz.sizeId}
                                    title={`Size ${sz.label} — Current: ${sz.current}, Arrived: ${sz.arrived}, Issued: ${sz.issued} (Min: ${sz.minStock})`}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] ${getSizeChipClasses(
                                      sz.health,
                                      'current'
                                    )}`}
                                  >
                                    <span className="font-bold opacity-80">{sz.label}</span>
                                    <span className="font-extrabold tabular-nums">{sz.current}</span>
                                    <span className="text-[9px] opacity-70 tabular-nums">
                                      ({sz.arrived}/{sz.issued})
                                    </span>
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-wrap gap-1.5">
                                {row.sizes.map((sz) => (
                                  <div
                                    key={sz.sizeId}
                                    className={`inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-[11px] ${getSizeChipClasses(
                                      sz.health,
                                      activeSlideTab
                                    )}`}
                                  >
                                    <span className="font-semibold opacity-80">{sz.label}</span>
                                    <strong className="tabular-nums font-extrabold">
                                      {sz[activeSlideTab]}
                                    </strong>
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            /* Optional Compact Matrix View */
            <div className="surface-card overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-100 dark:border-[#26213c] flex flex-wrap items-center justify-between gap-2 bg-slate-50/70 dark:bg-[#1c1830]">
                <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
                  <Table2 className="w-4 h-4 text-brand-600" />
                  Compact Inventory Matrix (
                  {activeSlideTab === 'all' ? 'Current' : activeSlideTab.toUpperCase()})
                </h3>
                <span className="text-[11px] text-slate-500">
                  {filteredRows.length} uniform types shown
                </span>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead className="table-header">
                    <tr>
                      <th className="px-4 py-3 text-left">Common Item</th>
                      <th className="px-4 py-3 text-left">Uniform Type</th>
                      <th className="px-4 py-3 text-left">Size-Wise Breakdown</th>
                      <th className="px-4 py-3 text-right">Arrived</th>
                      <th className="px-4 py-3 text-right">Current</th>
                      <th className="px-4 py-3 text-right">Issued</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#26213c]">
                    {filteredRows.map((row) => {
                      const metricKey = activeSlideTab === 'all' ? 'current' : activeSlideTab;
                      return (
                        <tr
                          key={row.uniformTypeId}
                          className="hover:bg-slate-50/70 dark:hover:bg-[#1e1a30]/50 transition"
                        >
                          <td className="px-4 py-3 whitespace-nowrap">
                            <Badge variant="brand">{row.commonItemName}</Badge>
                          </td>
                          <td className="px-4 py-3 font-semibold text-slate-900 dark:text-white whitespace-nowrap">
                            {row.uniformTypeName}
                          </td>
                          <td className="px-4 py-3">
                            <div className="flex flex-wrap gap-1.5">
                              {row.sizes.map((sz) => (
                                <span
                                  key={sz.sizeId}
                                  className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border text-[11px] ${getSizeChipClasses(
                                    sz.health,
                                    metricKey
                                  )}`}
                                >
                                  <span className="opacity-80">{sz.label}:</span>
                                  <strong className="tabular-nums">{sz[metricKey]}</strong>
                                </span>
                              ))}
                            </div>
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-emerald-700 dark:text-emerald-400 tabular-nums">
                            {formatNumber(row.totalArrived)}
                          </td>
                          <td className="px-4 py-3 text-right font-bold text-brand-700 dark:text-brand-300 tabular-nums">
                            {formatNumber(row.totalCurrent)}
                          </td>
                          <td className="px-4 py-3 text-right font-semibold text-sky-700 dark:text-sky-400 tabular-nums">
                            {formatNumber(row.totalIssued)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Category-Wise Stock Analysis */}
          <div className="space-y-4 pt-2">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  Category-Wise Stock Analysis
                </h3>
                <p className="text-xs text-slate-500">
                  Interactive department breakdowns — each category exports cleanly onto its own PPT slide.
                </p>
              </div>
              <Badge variant="brand">{categorySections.length} Categories</Badge>
            </div>

            {categorySections.length === 0 ? (
              <div className="surface-card">
                <EmptyState
                  icon={Layers}
                  title="No Categories Configured"
                  description="Create categories and assign uniform types in Admin Panel to see category-wise analytics."
                />
              </div>
            ) : (
              <>
                {/* Category Filter Pills */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedCategoryId('all')}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                      selectedCategoryId === 'all'
                        ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                        : 'bg-white dark:bg-[#1a162b] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#322c4a] hover:border-brand-300'
                    }`}
                  >
                    All Categories ({categorySections.length})
                  </button>
                  {categorySections.map((cat) => (
                    <button
                      key={cat.categoryId}
                      type="button"
                      onClick={() => setSelectedCategoryId(cat.categoryId)}
                      className={`px-3.5 py-1.5 rounded-xl text-xs font-semibold border transition cursor-pointer ${
                        selectedCategoryId === cat.categoryId
                          ? 'bg-brand-600 text-white border-brand-600 shadow-sm'
                          : 'bg-white dark:bg-[#1a162b] text-slate-600 dark:text-slate-300 border-slate-200 dark:border-[#322c4a] hover:border-brand-300'
                      }`}
                    >
                      {cat.categoryName}
                      <span className="ml-1.5 opacity-75">({cat.items.length})</span>
                    </button>
                  ))}
                </div>

                {/* Category Cards */}
                <div
                  className={`grid gap-5 ${
                    selectedCategoryId === 'all' ? 'grid-cols-1 xl:grid-cols-2' : 'grid-cols-1'
                  }`}
                >
                  {visibleCategories.map((cat) => {
                    const globalIdx = categorySections.findIndex(
                      (c) => c.categoryId === cat.categoryId
                    );
                    return (
                      <div key={cat.categoryId} className="surface-card overflow-hidden flex flex-col">
                        {/* Category Header */}
                        <div className="px-5 py-4 border-b border-slate-100 dark:border-[#26213c] bg-gradient-to-r from-brand-50/70 via-white to-white dark:from-brand-950/30 dark:via-[#171426] dark:to-[#171426] flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2.5">
                            <Badge variant="brand">Slide {4 + globalIdx}+</Badge>
                            <h4 className="text-sm font-bold text-slate-900 dark:text-white">
                              {cat.categoryName}
                            </h4>
                            {!cat.active && <Badge variant="danger">Inactive</Badge>}
                          </div>
                          <div className="flex items-center gap-2 text-[11px] font-semibold">
                            <span className="px-2 py-0.5 rounded-lg bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-300">
                              Arr: {formatNumber(cat.totalArrived)}
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-brand-50 text-brand-700 dark:bg-brand-900/40 dark:text-brand-300">
                              Cur: {formatNumber(cat.totalCurrent)}
                            </span>
                            <span className="px-2 py-0.5 rounded-lg bg-sky-50 text-sky-700 dark:bg-sky-950/40 dark:text-sky-300">
                              Iss: {formatNumber(cat.totalIssued)}
                            </span>
                          </div>
                        </div>

                        {/* Category Items Body */}
                        {cat.items.length === 0 ? (
                          <div className="p-8 text-center text-xs text-slate-400">
                            No uniform types assigned to {cat.categoryName}.
                          </div>
                        ) : (
                          <div className="p-4 sm:p-5 space-y-3.5">
                            {cat.items.map((item) => {
                              const pool = item.totalCurrent + item.totalIssued;
                              const pct = pool > 0 ? Math.round((item.totalCurrent / pool) * 100) : 0;
                              return (
                                <div
                                  key={item.uniformTypeId}
                                  className="rounded-2xl border border-slate-100 dark:border-[#2a2444] bg-slate-50/50 dark:bg-[#1b172c] p-3.5 space-y-2.5"
                                >
                                  <div className="flex flex-wrap items-center justify-between gap-2">
                                    <div>
                                      <span className="text-sm font-bold text-slate-900 dark:text-white">
                                        {item.uniformTypeName}
                                      </span>
                                      <span className="ml-2 text-[10px] font-semibold text-slate-400">
                                        {item.commonItemName}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-3 text-[11px] font-semibold tabular-nums">
                                      <span className="text-emerald-700 dark:text-emerald-400">
                                        A: {item.totalArrived}
                                      </span>
                                      <span className="text-brand-700 dark:text-brand-300">
                                        C: {item.totalCurrent}
                                      </span>
                                      <span className="text-sky-700 dark:text-sky-400">
                                        I: {item.totalIssued}
                                      </span>
                                    </div>
                                  </div>

                                  <div className="h-1.5 w-full rounded-full bg-slate-200/70 dark:bg-[#2a2444] overflow-hidden flex">
                                    <div
                                      className="h-full bg-brand-600 transition-all duration-500"
                                      style={{ width: `${pct}%` }}
                                    />
                                    <div
                                      className="h-full bg-sky-400 transition-all duration-500"
                                      style={{ width: `${pool > 0 ? 100 - pct : 0}%` }}
                                    />
                                  </div>

                                  <div className="flex flex-wrap gap-1.5">
                                    {item.sizes.map((sz) => (
                                      <span
                                        key={sz.sizeId}
                                        title={`Arrived: ${sz.arrived} | Current: ${sz.current} | Issued by ${cat.categoryName}: ${sz.issued}`}
                                        className={`inline-flex items-center gap-1.5 px-2 py-1 rounded-lg border text-[10px] font-medium ${getSizeChipClasses(
                                          sz.health,
                                          'current'
                                        )}`}
                                      >
                                        <span className="font-bold">{sz.label}</span>
                                        <span className="tabular-nums">
                                          C:{sz.current}
                                        </span>
                                        <span className="opacity-70 tabular-nums">
                                          I:{sz.issued}
                                        </span>
                                      </span>
                                    ))}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        </>
      )}
    </div>
  );
}
