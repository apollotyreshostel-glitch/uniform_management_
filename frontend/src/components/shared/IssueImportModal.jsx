import React, { useState, useRef, useMemo } from 'react';
import {
  Upload,
  Download,
  FileSpreadsheet,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  X,
  Users,
  Clock,
  ShieldAlert,
} from 'lucide-react';
import { Modal, Badge } from '../ui/Primitives';
import {
  downloadIssueImportTemplate,
  parseIssueImportExcel,
  ISSUE_IMPORT_HEADERS,
} from '../../services/excelImportService';
import { useApp } from '../../context/AppContext';

export function IssueImportModal({ open, onClose }) {
  const { state, inventoryLedger, commitBulkIssueImport, notify } = useApp();

  const fileRef = useRef(null);
  const [fileName, setFileName] = useState('');
  const [result, setResult] = useState(null);
  const [parseError, setParseError] = useState('');
  const [busy, setBusy] = useState(false);
  const [allowDuplicate, setAllowDuplicate] = useState(false);
  const [importRef, setImportRef] = useState('');

  const makeRef = () => {
    const d = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const rand = Math.random().toString(36).slice(2, 6).toUpperCase();
    return `IMP-ISS-${d}-${rand}`;
  };

  const reset = () => {
    setFileName('');
    setResult(null);
    setParseError('');
    setAllowDuplicate(false);
    setImportRef('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose?.();
  };

  const isDuplicateFingerprint = useMemo(() => {
    if (!result?.fingerprint) return false;
    return (state.issues || []).some((iss) =>
      String(iss.remarks || '').includes(result.fingerprint)
    );
  }, [result, state.issues]);

  const handleDownloadTemplate = async () => {
    try {
      await downloadIssueImportTemplate(state, state.settings.primaryColor);
      notify('Issue Import Template downloaded');
    } catch (err) {
      notify(err.message || 'Failed to download template', 'error');
    }
  };

  const handleFile = async (file) => {
    if (!file) return;
    setParseError('');
    setResult(null);
    setAllowDuplicate(false);
    setFileName(file.name);

    if (!/\.xlsx$/i.test(file.name)) {
      setParseError('Invalid file format. Please upload a valid .xlsx Excel file.');
      return;
    }

    setBusy(true);
    try {
      const parsed = await parseIssueImportExcel(file, state, inventoryLedger);
      setResult(parsed);
      setImportRef(makeRef());
      if (parsed.resolvedRows.length === 0 && parsed.errorRows.length === 0) {
        setParseError('No issue rows found in the uploaded Excel file.');
      }
    } catch (err) {
      setParseError(err.message || 'Could not read the uploaded Excel file.');
    } finally {
      setBusy(false);
    }
  };

  const hasBlockers = Boolean(
    result &&
      (result.errorRows.length > 0 || result.summary.blockedTraineeCount > 0)
  );
  const blockedByDup = isDuplicateFingerprint && !allowDuplicate;
  const canConfirm = Boolean(
    result &&
      result.traineeGroups.length > 0 &&
      !hasBlockers &&
      !blockedByDup &&
      !busy
  );

  const handleConfirm = () => {
    if (!canConfirm) return;
    const res = commitBulkIssueImport(
      result.traineeGroups,
      importRef,
      result.fingerprint
    );
    if (res?.ok) handleClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title="Import Issue Excel"
      subtitle="Upload multiple trainees in one Excel. Uniform Types are automatically mapped from your Admin Panel category settings."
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
            Confirm Import ({result?.summary?.totalTrainees || 0} Trainee
            {(result?.summary?.totalTrainees || 0) === 1 ? '' : 's'})
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Step 1: Exact 6-column Template Download */}
        <div className="rounded-2xl border border-brand-200/80 dark:border-brand-800/50 bg-brand-50/40 dark:bg-brand-900/15 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-brand-900 dark:text-brand-200">
                1. Download Issue Import Template (.xlsx)
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Exact 7 columns only — <strong>no Uniform Type</strong> and <strong>no purchase cost</strong> required. Sheet 2 shows your live Category Mapping Guide.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDownloadTemplate}
              className="btn-primary !py-1.5 !px-3.5 !text-xs"
            >
              <Download className="w-3.5 h-3.5" />
              Download Issue Import Template
            </button>
          </div>

          <div className="flex flex-wrap gap-1.5 text-[10px]">
            {ISSUE_IMPORT_HEADERS.map((h, i) => (
              <span
                key={h}
                className="px-2.5 py-1 rounded-lg font-semibold bg-white dark:bg-[#161326] text-slate-700 dark:text-slate-200 border border-brand-200/70 dark:border-[#322c4a]"
              >
                {i + 1}. {h}
                {h === 'ID' || h === 'Date' || h === 'Name' ? (
                  <span className="ml-1 font-normal text-slate-400">(Optional)</span>
                ) : (
                  <span className="ml-0.5 text-rose-500">*</span>
                )}
              </span>
            ))}
          </div>

          <div className="overflow-x-auto rounded-xl border border-brand-200/60 dark:border-[#322c4a] bg-white dark:bg-[#141122]">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 dark:bg-[#1e1a30] text-slate-600 dark:text-slate-300">
                <tr>
                  {ISSUE_IMPORT_HEADERS.map((h) => (
                    <th key={h} className="px-3 py-1.5 text-left font-bold">
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#26213c] text-slate-600 dark:text-slate-300">
                <tr>
                  <td className="px-3 py-1.5 font-mono">2026-12-31</td>
                  <td className="px-3 py-1.5">Arun</td>
                  <td className="px-3 py-1.5">TR101</td>
                  <td className="px-3 py-1.5">Trainee</td>
                  <td className="px-3 py-1.5">T-Shirt</td>
                  <td className="px-3 py-1.5">M</td>
                  <td className="px-3 py-1.5">2</td>
                </tr>
                <tr>
                  <td className="px-3 py-1.5 font-mono">2026-12-31</td>
                  <td className="px-3 py-1.5">Arun</td>
                  <td className="px-3 py-1.5">TR101</td>
                  <td className="px-3 py-1.5">Trainee</td>
                  <td className="px-3 py-1.5">Pant</td>
                  <td className="px-3 py-1.5">32</td>
                  <td className="px-3 py-1.5">2</td>
                </tr>
                <tr>
                  <td className="px-3 py-1.5 font-mono">2026-12-31</td>
                  <td className="px-3 py-1.5">Kumar</td>
                  <td className="px-3 py-1.5 italic text-slate-400">(blank → Pending ID)</td>
                  <td className="px-3 py-1.5">Trainee</td>
                  <td className="px-3 py-1.5">T-Shirt</td>
                  <td className="px-3 py-1.5">L</td>
                  <td className="px-3 py-1.5">2</td>
                </tr>
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-slate-500">
            Multiple uniform rows for the same trainee are grouped into <strong>ONE issue transaction</strong> automatically. Ambiguous category mappings are flagged instead of guessed.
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
            {fileName ? `Selected: ${fileName}` : '2. Drop your filled Issue Excel (.xlsx) file here or browse'}
          </p>
          <div className="flex items-center justify-center gap-2 mt-3">
            <label className="btn-secondary !py-1.5 !px-3.5 !text-xs cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              {busy ? 'Mapping & Validating...' : fileName ? 'Choose Another File' : 'Choose Excel File'}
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

        {/* Step 3: Summary + Errors + Grouped Preview */}
        {result && (
          <div className="space-y-4">
            {/* Import Ref + Summary Metrics */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="brand">
                  <Users className="w-3.5 h-3.5" /> {result.summary.totalTrainees} Trainees
                </Badge>
                <Badge variant="info">
                  {result.summary.totalUniformEntries} Uniform Entries
                </Badge>
                <Badge variant="success">
                  Total Qty: {result.summary.totalQuantity}
                </Badge>
                {result.summary.pendingIdCount > 0 && (
                  <Badge variant="warning">
                    <Clock className="w-3.5 h-3.5" /> Pending ID: {result.summary.pendingIdCount}
                  </Badge>
                )}
                {result.summary.invalidRows > 0 && (
                  <Badge variant="danger">
                    <AlertCircle className="w-3.5 h-3.5" /> Invalid Rows: {result.summary.invalidRows}
                  </Badge>
                )}
                {result.summary.insufficientRowCount > 0 && (
                  <Badge variant="danger">
                    <AlertTriangle className="w-3.5 h-3.5" /> Stock Warnings: {result.summary.insufficientRowCount}
                  </Badge>
                )}
              </div>
              {importRef && (
                <span className="text-[11px] font-mono text-slate-400">
                  Batch Ref: <strong className="text-slate-600 dark:text-slate-200">{importRef}</strong>
                </span>
              )}
            </div>

            {/* Duplicate Import Protection */}
            {isDuplicateFingerprint && (
              <div className="rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-300 dark:border-amber-700 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="flex items-start gap-2.5 text-xs text-amber-900 dark:text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-600" />
                  <div>
                    <p className="font-bold">Possible Duplicate Import Detected!</p>
                    <p className="text-[11px] opacity-90">
                      An identical Excel batch (fingerprint <code>{result.fingerprint}</code>) was already imported previously.
                    </p>
                  </div>
                </div>
                <label className="inline-flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200 shrink-0 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={allowDuplicate}
                    onChange={(e) => setAllowDuplicate(e.target.checked)}
                    className="rounded border-amber-400 text-amber-600 focus:ring-amber-500"
                  />
                  Import again anyway
                </label>
              </div>
            )}

            {/* Validation / Mapping / Ambiguity Errors */}
            {result.errorRows.length > 0 && (
              <div className="rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-3.5 space-y-1.5">
                <p className="text-xs font-bold text-rose-800 dark:text-rose-300 flex items-center gap-1.5">
                  <AlertCircle className="w-4 h-4" />
                  Fix these errors before confirming import ({result.errorRows.length}):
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

            {/* Insufficient Stock Blocker Banner */}
            {result.summary.blockedTraineeCount > 0 && (
              <div className="rounded-xl bg-rose-50/80 dark:bg-rose-950/30 border border-rose-200 dark:border-rose-800/50 p-3 text-xs text-rose-800 dark:text-rose-300 flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 shrink-0" />
                <span>
                  <strong>{result.summary.blockedTraineeCount} trainee(s)</strong> have insufficient stock for one or more requested items. Partial issuing is blocked — update stock or correct the Excel file before confirming.
                </span>
              </div>
            )}

            {/* Grouped Preview By Trainee */}
            {result.traineeGroups.length > 0 && (
              <div className="space-y-3 max-h-80 overflow-y-auto pr-1">
                {result.traineeGroups.map((group) => (
                  <div
                    key={group.groupKey}
                    className={`rounded-2xl border overflow-hidden ${
                      group.hasStockIssue
                        ? 'border-rose-300 dark:border-rose-800/70'
                        : 'border-slate-200 dark:border-[#2e2948]'
                    }`}
                  >
                    <div
                      className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2 ${
                        group.hasStockIssue
                          ? 'bg-rose-50/80 dark:bg-rose-950/30'
                          : 'bg-slate-50/80 dark:bg-[#1c1830]'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <strong className="text-slate-900 dark:text-white">
                          {group.employeeName || 'Unnamed'}
                        </strong>
                        <span className="text-slate-400">–</span>
                        {group.employeeId ? (
                          <span className="font-mono font-semibold text-brand-700 dark:text-brand-300">
                            {group.employeeId}
                          </span>
                        ) : (
                          <Badge variant="warning">Pending ID</Badge>
                        )}
                        <Badge variant="brand">{group.categoryName}</Badge>
                        {group.issueDate && (
                          <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                            · {group.issueDate}
                          </span>
                        )}
                        {group.nameMismatchWarning && (
                          <Badge variant="warning">Name differs on same ID</Badge>
                        )}
                      </div>
                      <Badge variant={group.hasStockIssue ? 'danger' : 'success'}>
                        {group.hasStockIssue ? 'Blocked · Insufficient Stock' : `${group.rows.length} Item(s) · Ready`}
                      </Badge>
                    </div>

                    <div className="overflow-x-auto">
                      <table className="w-full text-[11px]">
                        <thead className="bg-white dark:bg-[#141122] text-slate-400 border-b border-slate-100 dark:border-[#26213c]">
                          <tr>
                            <th className="px-3 py-1.5 text-center w-12">Row</th>
                            <th className="px-3 py-1.5 text-left">Common Item</th>
                            <th className="px-3 py-1.5 text-left">Resolved Uniform Type</th>
                            <th className="px-3 py-1.5 text-center">Size</th>
                            <th className="px-3 py-1.5 text-right">Qty</th>
                            <th className="px-3 py-1.5 text-right">Avail Stock</th>
                            <th className="px-3 py-1.5 text-left">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100 dark:divide-[#26213c] bg-white dark:bg-[#171426]">
                          {group.rows.map((r) => (
                            <tr
                              key={`${group.groupKey}_${r.rowNumber}`}
                              className={r.isShort ? 'bg-rose-50/40 dark:bg-rose-950/15' : ''}
                            >
                              <td className="px-3 py-1.5 text-center text-slate-400">{r.rowNumber}</td>
                              <td className="px-3 py-1.5">{r.commonItemName}</td>
                              <td className="px-3 py-1.5 font-semibold text-slate-900 dark:text-white">
                                {r.uniformTypeName}
                              </td>
                              <td className="px-3 py-1.5 text-center">
                                <Badge>{r.sizeLabel}</Badge>
                              </td>
                              <td className="px-3 py-1.5 text-right font-bold tabular-nums">{r.quantity}</td>
                              <td className="px-3 py-1.5 text-right tabular-nums text-slate-500">
                                {r.availableStock}
                              </td>
                              <td className="px-3 py-1.5">
                                {r.isShort ? (
                                  <span className="text-rose-600 dark:text-rose-400 font-semibold">
                                    {r.status}
                                  </span>
                                ) : (
                                  <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                    Ready
                                  </span>
                                )}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
