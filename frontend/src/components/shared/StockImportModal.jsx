import React, { useState, useRef } from 'react';
import {
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  X,
  ArrowRight,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { Modal, Badge } from '../ui/Primitives';
import {
  downloadStockUpdateTemplate,
  parseStockUpdateExcel,
  STOCK_UPDATE_HEADERS,
} from '../../services/excelImportService';
import { useApp } from '../../context/AppContext';

export function StockImportModal({ open, onClose }) {
  const { state, inventoryLedger, applyStockUpdateImport, notify } = useApp();

  const fileRef = useRef(null);
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState(null);
  const [parseError, setParseError] = useState('');
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setFileName('');
    setResult(null);
    setParseError('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose?.();
  };

  const handleDownloadTemplate = async () => {
    try {
      await downloadStockUpdateTemplate(state, inventoryLedger, state.settings.primaryColor);
      notify('Stock Update Template downloaded');
    } catch (err) {
      notify(err.message || 'Failed to download template', 'error');
    }
  };

  const handleFile = async (file) => {
    if (!file) return;
    setParseError('');
    setResult(null);
    setFileName(file.name);

    if (!/\.xlsx$/i.test(file.name)) {
      setParseError('Invalid file format. Please upload a valid .xlsx Excel file.');
      return;
    }

    setBusy(true);
    try {
      const parsed = await parseStockUpdateExcel(file, state, inventoryLedger);
      setResult(parsed);
      if (parsed.updateRows.length === 0 && parsed.errorRows.length === 0) {
        setParseError(
          'No quantity updates detected. Fill either "Quantity To Add" or "Replace With Total Stock" on the rows you want to update.'
        );
      }
    } catch (err) {
      setParseError(err.message || 'Could not read the uploaded Excel file.');
    } finally {
      setBusy(false);
    }
  };

  const handleConfirm = () => {
    if (!result || result.errorRows.length > 0 || result.updateRows.length === 0) return;
    const ok = applyStockUpdateImport(result.updateRows);
    if (ok) handleClose();
  };

  const canConfirm =
    Boolean(result) && result.updateRows.length > 0 && result.errorRows.length === 0 && !busy;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Import Stock Excel"
      subtitle="Update inventory using Add Stock or Replace Total Stock methods. Preview changes before applying."
      size="xl"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={handleClose}>
            Cancel Import
          </button>
          <button
            type="button"
            disabled={!canConfirm}
            onClick={handleConfirm}
            className="btn-primary"
          >
            <CheckCircle2 className="w-4 h-4" />
            Confirm Import ({result?.updateRows?.length || 0})
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Step 1: Template Download & Rules */}
        <div className="rounded-2xl border border-brand-200/80 dark:border-brand-800/50 bg-brand-50/40 dark:bg-brand-900/15 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-brand-900 dark:text-brand-200">
                1. Download Existing Stock Update Template (.xlsx)
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Contains all configured Common Item → Uniform Type → Size combinations with current stock & latest arrival.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="btn-primary !py-1.5 !px-3.5 !text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              Download Stock Update Template
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[10px]">
            {STOCK_UPDATE_HEADERS.map((h, i) => (
              <span
                key={h}
                className={`px-2 py-1 rounded-lg font-semibold border ${
                  i === 6
                    ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300 dark:border-emerald-800'
                    : i === 7
                    ? 'bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/40 dark:text-amber-300 dark:border-amber-800'
                    : i === 8
                    ? 'bg-sky-50 text-sky-700 border-sky-200 dark:bg-sky-950/40 dark:text-sky-300 dark:border-sky-800'
                    : 'bg-white text-slate-600 border-slate-200 dark:bg-[#161326] dark:text-slate-300 dark:border-[#322c4a]'
                }`}
              >
                {i + 1}. {h}
                {i === 8 && <span className="ml-0.5 text-rose-500">*</span>}
              </span>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-[11px]">
            <div className="rounded-xl bg-emerald-50/70 dark:bg-emerald-950/25 border border-emerald-200/70 dark:border-emerald-800/40 p-2.5">
              <strong className="text-emerald-800 dark:text-emerald-300 flex items-center gap-1">
                <Plus className="w-3.5 h-3.5" /> Method 1: Quantity To Add
              </strong>
              <p className="text-emerald-700/90 dark:text-emerald-300/80 mt-0.5">
                Adds entered quantity to existing stock (e.g. 100 + 50 = 150).
              </p>
            </div>
            <div className="rounded-xl bg-amber-50/70 dark:bg-amber-950/25 border border-amber-200/70 dark:border-amber-800/40 p-2.5">
              <strong className="text-amber-800 dark:text-amber-300 flex items-center gap-1">
                <RefreshCw className="w-3.5 h-3.5" /> Method 2: Replace With Total Stock
              </strong>
              <p className="text-amber-700/90 dark:text-amber-300/80 mt-0.5">
                Replaces existing total stock directly (e.g. 100 → 180). Zero allowed.
              </p>
            </div>
          </div>
          <p className="text-[10px] text-slate-500">
            Leave both update columns blank to keep a row unchanged. Never fill both columns in the same row. <strong>Date *</strong> is required for every updated row (YYYY-MM-DD or DD-MM-YYYY) — stock updates strictly on that exact date. Negative numbers & duplicate rows are rejected.
          </p>
        </div>

        {/* Step 2: Upload Dropzone */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            handleFile(e.dataTransfer.files?.[0]);
          }}
          className="rounded-2xl border-2 border-dashed border-slate-300 dark:border-[#39325a] hover:border-brand-500 transition p-6 text-center bg-slate-50/60 dark:bg-[#141122]"
        >
          <FileSpreadsheet className="w-8 h-8 text-brand-600 dark:text-brand-400 mx-auto mb-2" />
          <p className="text-xs font-semibold text-slate-800 dark:text-slate-100">
            {fileName ? `Selected: ${fileName}` : '2. Drop your updated Stock Excel (.xlsx) file here or browse'}
          </p>
          <div className="flex items-center justify-center gap-2 mt-3">
            <label className="btn-secondary !py-1.5 !px-3.5 !text-xs cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {busy ? 'Reading...' : fileName ? 'Choose Another File' : 'Choose Excel File'}
              <input
                ref={fileRef}
                type="file"
                accept=".xlsx"
                className="hidden"
                onChange={(e) => handleFile(e.target.files?.[0])}
              />
            </label>
            {fileName && (
              <button type="button" onClick={reset} className="btn-secondary !py-1.5 !px-2.5 !text-xs">
                <X className="w-3.5 h-3.5" /> Clear
              </button>
            )}
          </div>
        </div>

        {parseError && (
          <div className="flex items-center gap-2.5 p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs text-rose-700 dark:text-rose-300">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{parseError}</span>
          </div>
        )}

        {/* Step 3: Validation Summary & Preview */}
        {result && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="brand">
                {result.updateRows.length} Record(s) To Update
              </Badge>
              <Badge variant="success">
                Add: {result.addCount}
              </Badge>
              <Badge variant="warning">
                Replace: {result.replaceCount}
              </Badge>
              <Badge variant="default">
                Unchanged: {result.unchangedCount}
              </Badge>
              {result.errorRows.length > 0 && (
                <Badge variant="danger">
                  <AlertCircle className="w-3.5 h-3.5" /> {result.errorRows.length} Error(s)
                </Badge>
              )}
            </div>

            {result.errorRows.length > 0 && (
              <div className="rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-3.5 space-y-1.5">
                <p className="text-xs font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4" />
                  Fix these errors in your Excel file before confirming import:
                </p>
                <div className="max-h-36 overflow-y-auto text-[11px] space-y-1 text-rose-700 dark:text-rose-300">
                  {result.errorRows.map((err, i) => (
                    <div key={i}>
                      <strong>Row {err.rowNumber}:</strong> {err.reason}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {result.updateRows.length > 0 && (
              <div className="overflow-x-auto max-h-64 rounded-xl border border-slate-200 dark:border-[#2e2948]">
                <table className="w-full text-[11px]">
                  <thead className="table-header sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-center">Row</th>
                      <th className="px-3 py-2 text-left">Date</th>
                      <th className="px-3 py-2 text-left">Common Item</th>
                      <th className="px-3 py-2 text-left">Uniform Type</th>
                      <th className="px-3 py-2 text-center">Size</th>
                      <th className="px-3 py-2 text-right">Existing Stock</th>
                      <th className="px-3 py-2 text-center">Update Method</th>
                      <th className="px-3 py-2 text-right">Entered Qty</th>
                      <th className="px-3 py-2 text-right">Final Stock</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#26213c]">
                    {result.updateRows.map((r) => (
                      <tr key={r.skuKey} className="hover:bg-slate-50/70 dark:hover:bg-[#1e1a30]/50">
                        <td className="px-3 py-2 text-center text-slate-400">{r.rowNumber}</td>
                        <td className="px-3 py-2 whitespace-nowrap text-slate-600 dark:text-slate-300 font-mono">{r.date}</td>
                        <td className="px-3 py-2"><Badge variant="brand">{r.commonItemName}</Badge></td>
                        <td className="px-3 py-2 font-semibold text-slate-900 dark:text-white">{r.uniformTypeName}</td>
                        <td className="px-3 py-2 text-center"><Badge>{r.sizeLabel}</Badge></td>
                        <td className="px-3 py-2 text-right text-slate-600 dark:text-slate-300 tabular-nums">{r.existingStock}</td>
                        <td className="px-3 py-2 text-center">
                          <Badge variant={r.method === 'ADD' ? 'success' : 'warning'}>
                            {r.method === 'ADD' ? 'Add Stock' : 'Replace Total'}
                          </Badge>
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums">
                          {r.method === 'ADD' ? `+${r.enteredQty}` : r.enteredQty}
                        </td>
                        <td className="px-3 py-2 text-right font-extrabold text-brand-700 dark:text-brand-300 tabular-nums whitespace-nowrap">
                          <span className="inline-flex items-center gap-1">
                            <span className="text-slate-400 font-normal">{r.existingStock}</span>
                            <ArrowRight className="w-3 h-3 text-slate-400" />
                            <span>{r.finalStock}</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
