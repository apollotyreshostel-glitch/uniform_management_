import React, { useState, useRef } from 'react';
import { Upload, Download, FileSpreadsheet, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { Modal, Badge } from '../ui/Primitives';
import { IMPORT_SCHEMAS, downloadImportTemplate, parseExcelImport } from '../../services/excelImportService';
import { useApp } from '../../context/AppContext';

export function ExcelImportModal({ open, onClose, mode = 'stock', onImport }) {
  const { state, notify } = useApp();
  const schema = IMPORT_SCHEMAS[mode] || IMPORT_SCHEMAS.stock;

  const fileRef = useRef(null);
  const [fileName, setFileName] = useState('');
  const [validRows, setValidRows] = useState([]);
  const [errorRows, setErrorRows] = useState([]);
  const [parseError, setParseError] = useState('');
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setFileName('');
    setValidRows([]);
    setErrorRows([]);
    setParseError('');
    if (fileRef.current) fileRef.current.value = '';
  };

  const handleClose = () => {
    reset();
    onClose?.();
  };

  const handleFile = async (file) => {
    if (!file) return;
    setParseError('');
    setValidRows([]);
    setErrorRows([]);
    setFileName(file.name);
    if (!/\.xlsx$/i.test(file.name)) {
      setParseError('Please upload a valid .xlsx Excel file (use the Sample Template below).');
      return;
    }
    setBusy(true);
    try {
      const res = await parseExcelImport(file, mode);
      setValidRows(res.validRows);
      setErrorRows(res.errorRows);
      if (res.validRows.length === 0 && res.errorRows.length === 0) {
        setParseError('No data rows found in the first worksheet.');
      }
    } catch (err) {
      setParseError(err.message || 'Could not read Excel file.');
    } finally {
      setBusy(false);
    }
  };

  const handleDownloadTemplate = async () => {
    try {
      await downloadImportTemplate(mode, state.settings.primaryColor);
      notify('Sample Excel template downloaded');
    } catch (err) {
      notify('Failed to download template', 'error');
    }
  };

  const handleCommit = () => {
    if (!validRows.length) return;
    onImport?.(validRows);
    handleClose();
  };

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={schema.title}
      subtitle={schema.description}
      size="xl"
      footer={
        <>
          <button type="button" className="btn-secondary" onClick={handleClose}>
            Cancel
          </button>
          <button
            type="button"
            disabled={validRows.length === 0 || busy}
            onClick={handleCommit}
            className="btn-primary"
          >
            <Upload className="w-4 h-4" />
            Push {validRows.length} Valid Row(s)
          </button>
        </>
      }
    >
      <div className="space-y-5">
        {/* Step 1: Download Template + Exact Column Format */}
        <div className="rounded-2xl border border-brand-200/80 dark:border-brand-800/50 bg-brand-50/40 dark:bg-brand-900/15 p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-xs font-bold text-brand-900 dark:text-brand-200">
                1. Follow This Exact Excel Format (.xlsx)
              </p>
              <p className="text-[11px] text-slate-600 dark:text-slate-400">
                Download the ready sample template, fill your real data in Sheet 1 (<strong>Data</strong>), and upload it below.
              </p>
            </div>
            <button type="button" onClick={handleDownloadTemplate} className="btn-primary !py-1.5 !px-3.5 !text-xs">
              <Download className="w-3.5 h-3.5" />
              Download Sample Excel (.xlsx)
            </button>
          </div>

          <div className="overflow-x-auto rounded-xl border border-brand-200/60 dark:border-[#322c4a] bg-white dark:bg-[#141122]">
            <table className="w-full text-[11px]">
              <thead className="bg-slate-50 dark:bg-[#1e1a30] text-slate-600 dark:text-slate-300">
                <tr>
                  {schema.columns.map((col) => (
                    <th key={col.key} className="px-3 py-2 text-left font-bold whitespace-nowrap">
                      {col.label}
                      {col.required && <span className="text-rose-500 ml-0.5">*</span>}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-[#26213c]">
                {schema.sampleRows.slice(0, 3).map((row, idx) => (
                  <tr key={idx} className="text-slate-600 dark:text-slate-300">
                    {schema.columns.map((col) => (
                      <td key={col.key} className="px-3 py-1.5 whitespace-nowrap">
                        {row[col.key] === '' ? <span className="text-slate-400 italic">(blank)</span> : String(row[col.key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-[10px] text-slate-500">
            * Required columns. First row must contain the column headers. Includes a <strong>Format Guide</strong> sheet inside the downloaded template.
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
            {fileName ? `Selected: ${fileName}` : '2. Drop your filled .xlsx file here or click to browse'}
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

        {/* Step 3: Live Validation Preview */}
        {(validRows.length > 0 || errorRows.length > 0) && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <Badge variant="success">
                <CheckCircle2 className="w-3.5 h-3.5" /> {validRows.length} Valid Row(s)
              </Badge>
              {errorRows.length > 0 && (
                <Badge variant="danger">
                  <AlertCircle className="w-3.5 h-3.5" /> {errorRows.length} Skipped (Errors)
                </Badge>
              )}
            </div>

            {errorRows.length > 0 && (
              <div className="rounded-xl bg-rose-50/70 dark:bg-rose-950/20 border border-rose-200/80 dark:border-rose-800/40 p-3 max-h-28 overflow-y-auto text-[11px] space-y-1 text-rose-700 dark:text-rose-300">
                {errorRows.map((e, i) => (
                  <div key={i}>
                    <strong>Row {e.rowNumber}:</strong> {e.reason}
                  </div>
                ))}
              </div>
            )}

            {validRows.length > 0 && (
              <div className="overflow-x-auto max-h-52 rounded-xl border border-slate-200 dark:border-[#2e2948]">
                <table className="w-full text-[11px]">
                  <thead className="table-header sticky top-0">
                    <tr>
                      <th className="px-3 py-2 text-center">#</th>
                      {schema.columns.map((col) => (
                        <th key={col.key} className="px-3 py-2 text-left whitespace-nowrap">
                          {col.label}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-[#26213c]">
                    {validRows.slice(0, 25).map((r, i) => (
                      <tr key={i}>
                        <td className="px-3 py-1.5 text-center text-slate-400">{r.rowNumber}</td>
                        {schema.columns.map((col) => (
                          <td key={col.key} className="px-3 py-1.5 whitespace-nowrap">
                            {r[col.key] === '' ? <span className="text-slate-400 italic">Pending ID</span> : String(r[col.key] ?? '')}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {validRows.length > 25 && (
                  <p className="text-[10px] text-center text-slate-400 py-2 bg-slate-50 dark:bg-[#1a162b]">
                    Showing first 25 of {validRows.length} valid rows. All {validRows.length} rows will be imported.
                  </p>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}
