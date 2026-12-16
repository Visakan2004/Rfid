import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Columns,
  Database,
  Download,
  FileSpreadsheet,
  History,
  RotateCcw,
  Search,
  Upload,
  XCircle,
} from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  Button,
  Card,
  ConfirmDialog,
  Drawer,
  INPUT_CLASS,
  Modal,
  PageHeader,
  SectionTabs,
} from '../components/ui.jsx';
import { SECTION_TABS } from '../config/navigation.js';

const SOURCE_BADGE = {
  imported: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  simulated: 'bg-amber-50 text-amber-700 border-amber-200',
  physical: 'bg-indigo-50 text-indigo-700 border-indigo-200',
  manual: 'bg-slate-100 text-slate-700 border-slate-200',
};

const DATASET_COLUMNS = {
  mens_collection: [
    { key: 'product_code', label: 'Product ID' },
    { key: 'sku', label: 'SKU' },
    { key: 'name', label: 'Product Name' },
    { key: 'category', label: 'Category' },
    { key: 'subcategory', label: 'Subcategory' },
    { key: 'brand', label: 'Brand' },
    { key: 'fabric', label: 'Fabric' },
    { key: 'color', label: 'Colour' },
    { key: 'size', label: 'Size' },
    { key: 'style', label: 'Style' },
    { key: 'occasion', label: 'Occasion' },
    { key: 'region', label: 'Region' },
    { key: 'price_inr', label: 'Price (INR)' },
    { key: 'stock_status', label: 'Status' },
    { key: 'data_source', label: 'Source' },
  ],
  rfid_tag_mapping: [
    { key: 'epc', label: 'RFID EPC' },
    { key: 'garment_unit_code', label: 'Unit ID' },
    { key: 'sku', label: 'SKU' },
    { key: 'product_name', label: 'Product Name' },
    { key: 'department', label: 'Department' },
    { key: 'size', label: 'Size' },
    { key: 'color', label: 'Colour' },
    { key: 'store_name', label: 'Store' },
    { key: 'zone_code', label: 'Zone' },
    { key: 'status', label: 'Tag Status' },
    { key: 'data_source', label: 'Source' },
  ],
  inventory: [
    { key: 'inventory_code', label: 'Inventory ID' },
    { key: 'sku', label: 'SKU' },
    { key: 'product_name', label: 'Product Name' },
    { key: 'department', label: 'Department' },
    { key: 'store_name', label: 'Store' },
    { key: 'zone_code', label: 'Zone' },
    { key: 'quantity_on_hand', label: 'On Hand' },
    { key: 'reserved_qty', label: 'Reserved' },
    { key: 'reorder_level', label: 'Reorder' },
    { key: 'stock_status', label: 'Status' },
    { key: 'data_source', label: 'Source' },
  ],
  rfid_events: [
    { key: 'event_uid', label: 'Event UID' },
    { key: 'tag_epc', label: 'RFID EPC' },
    { key: 'reader_code', label: 'Reader' },
    { key: 'sku', label: 'SKU' },
    { key: 'store_name', label: 'Store' },
    { key: 'zone_code', label: 'Zone' },
    { key: 'rssi', label: 'RSSI' },
    { key: 'event_type', label: 'Type' },
    { key: 'data_source', label: 'Source' },
    { key: 'event_timestamp', label: 'Timestamp' },
  ],
  sales_transactions: [
    { key: 'transaction_ref', label: 'Transaction Ref' },
    { key: 'sku', label: 'SKU' },
    { key: 'product_name', label: 'Product Name' },
    { key: 'department', label: 'Department' },
    { key: 'tag_epc', label: 'RFID EPC' },
    { key: 'store_name', label: 'Store' },
    { key: 'quantity', label: 'Qty' },
    { key: 'amount', label: 'Amount (INR)' },
    { key: 'payment_method', label: 'Payment' },
    { key: 'data_source', label: 'Source' },
    { key: 'purchased_at', label: 'Purchased At' },
  ],
  store_zones: [
    { key: 'code', label: 'Zone Code' },
    { key: 'name', label: 'Zone Name' },
    { key: 'store_name', label: 'Store' },
    { key: 'zone_type', label: 'Zone Type' },
    { key: 'department', label: 'Department' },
    { key: 'floor_level', label: 'Floor' },
    { key: 'description', label: 'Description' },
    { key: 'data_source', label: 'Source' },
  ],
};

function getColumnsForDataset(key) {
  if (key.endsWith('_collection')) return DATASET_COLUMNS.mens_collection;
  return DATASET_COLUMNS[key] || DATASET_COLUMNS.mens_collection;
}

export default function DatasetManagementPage() {
  const { hasPermission } = useAuth();
  const { addToast } = useToast();

  const canImport = hasPermission('datasets.import');
  const canExport = hasPermission('datasets.export');

  const [datasets, setDatasets] = useState([]);
  const [fieldSchemas, setFieldSchemas] = useState({});
  const [stores, setStores] = useState([]);
  const [activeDataset, setActiveDataset] = useState('mens_collection');
  const [viewMode, setViewMode] = useState('records'); // 'records' | 'history'

  // Filters & Table State
  const [department, setDepartment] = useState('all');
  const [search, setSearch] = useState('');
  const [storeId, setStoreId] = useState('all');
  const [dataSource, setDataSource] = useState('all');
  const [stockStatus, setStockStatus] = useState('all');
  const [sortBy, setSortBy] = useState('id');
  const [sortDir, setSortDir] = useState('desc');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);

  const [rows, setRows] = useState([]);
  const [totalRows, setTotalRows] = useState(0);
  const [loadingRows, setLoadingRows] = useState(false);
  const [historyRows, setHistoryRows] = useState([]);
  const [hiddenCols, setHiddenCols] = useState({});
  const [showColMenu, setShowColMenu] = useState(false);
  const [selectedRecord, setSelectedRecord] = useState(null);

  // Import Modal State
  const [importOpen, setImportOpen] = useState(false);
  const [importFile, setImportFile] = useState(null);
  const [importMode, setImportMode] = useState('insert_only');
  const [previewData, setPreviewData] = useState(null);
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [previewTab, setPreviewTab] = useState('valid'); // 'valid' | 'errors' | 'mapping'
  const [overwriteConfirmed, setOverwriteConfirmed] = useState(false);
  const [importing, setImporting] = useState(false);
  const [rollbackTarget, setRollbackTarget] = useState(null);

  const columns = useMemo(() => getColumnsForDataset(activeDataset), [activeDataset]);
  const visibleColumns = useMemo(
    () => columns.filter((c) => !hiddenCols[`${activeDataset}:${c.key}`]),
    [columns, hiddenCols, activeDataset]
  );

  const loadSummary = useCallback(async () => {
    try {
      const [sumRes, storesRes] = await Promise.all([
        apiRequest('/api/datasets/summary'),
      ]);
      setDatasets(sumRes.datasets || []);
      setFieldSchemas(sumRes.fields || {});
      setStores([]);
    } catch (err) {
      addToast(err.message || 'Failed to load dataset summary', 'error');
    }
  }, [addToast]);

  const loadRecords = useCallback(async () => {
    setLoadingRows(true);
    try {
      const qs = buildQuery({
        department,
        search,
        dataSource,
        stockStatus,
        sortBy,
        sortDir,
        page,
        pageSize,
      });
      const res = await apiRequest(`/api/datasets/${activeDataset}/records${qs}`);
      setRows(res.rows || []);
      setTotalRows(res.total || 0);
    } catch (err) {
      addToast(err.message || 'Failed to load dataset records', 'error');
    } finally {
      setLoadingRows(false);
    }
  }, [activeDataset, department, search, dataSource, stockStatus, sortBy, sortDir, page, pageSize, addToast]);

  const loadHistory = useCallback(async () => {
    try {
      const res = await apiRequest(`/api/datasets/history${buildQuery({ datasetKey: activeDataset, limit: 50 })}`);
      setHistoryRows(res.history || []);
    } catch (err) {
      addToast(err.message || 'Failed to load import history', 'error');
    }
  }, [activeDataset, addToast]);

  useEffect(() => {
    loadSummary();
  }, [loadSummary]);

  useEffect(() => {
    if (viewMode === 'records') {
      loadRecords();
    } else {
      loadHistory();
    }
  }, [viewMode, loadRecords, loadHistory]);

  function handleSelectDataset(key) {
    setActiveDataset(key);
    setPage(1);
    setSortBy('id');
    setSortDir('desc');
    setDepartment('all');
    setSearch('');
  }

  function handleSort(colKey) {
    if (sortBy === colKey) {
      setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortBy(colKey);
      setSortDir('asc');
    }
  }

  async function handleDownloadTemplate(key) {
    try {
      const res = await apiRequest(`/api/datasets/template${buildQuery({ datasetKey: key })}`, { rawResponse: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = key === 'all' ? 'stylehub_all_datasets_template.xlsx' : `stylehub_${key}_template.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
      addToast('Excel template downloaded', 'success');
    } catch (err) {
      addToast(err.message || 'Template download failed', 'error');
    }
  }

  async function handleExport(format) {
    try {
      const colsParam = visibleColumns.map((c) => c.key).join(',');
      const qs = buildQuery({
        format,
        department,
        search,
        storeId,
        dataSource,
        stockStatus,
        columns: colsParam,
      });
      const res = await apiRequest(`/api/datasets/${activeDataset}/export${qs}`, { rawResponse: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${activeDataset}_export.${format}`;
      a.click();
      URL.revokeObjectURL(url);
      addToast(`Exported ${activeDataset} to ${format.toUpperCase()}`, 'success');
    } catch (err) {
      addToast(err.message || 'Export failed', 'error');
    }
  }

  async function handlePreviewUpload(e) {
    e?.preventDefault();
    if (!importFile) {
      addToast('Please select an .xlsx or .csv file first', 'warning');
      return;
    }
    setImporting(true);
    try {
      const fd = new FormData();
      fd.append('file', importFile);
      fd.append('datasetKey', activeDataset);
      fd.append('importMode', importMode);
      const res = await apiRequest('/api/datasets/preview', { method: 'POST', body: fd });
      setPreviewData(res);
      setActiveSheetIdx(0);
      setOverwriteConfirmed(false);
      setPreviewTab(res.worksheets?.[0]?.rejectedRowsCount > 0 ? 'errors' : 'valid');
    } catch (err) {
      addToast(err.message || 'Failed to parse uploaded file', 'error');
    } finally {
      setImporting(false);
    }
  }

  async function handleRevalidate(nextSheetMappings, nextColMappings, nextMode) {
    if (!previewData) return;
    setImporting(true);
    try {
      const res = await apiRequest(`/api/datasets/preview/${previewData.previewId}/revalidate`, {
        method: 'POST',
        body: {
          sheetMappings: nextSheetMappings,
          columnMappings: nextColMappings,
          importMode: nextMode || importMode,
        },
      });
      setPreviewData(res);
    } catch (err) {
      addToast(err.message || 'Re-validation failed', 'error');
    } finally {
      setImporting(false);
    }
  }

  async function handleConfirmImport() {
    if (!previewData) return;
    setImporting(true);
    try {
      const res = await apiRequest('/api/datasets/confirm', {
        method: 'POST',
        body: {
          previewId: previewData.previewId,
          overwriteConfirmed,
        },
      });
      const totalInserted = (res.batches || []).reduce((s, b) => s + b.inserted, 0);
      const totalUpdated = (res.batches || []).reduce((s, b) => s + b.updated, 0);
      addToast(`Import committed: ${totalInserted} inserted, ${totalUpdated} updated`, 'success');
      setImportOpen(false);
      setPreviewData(null);
      setImportFile(null);
      loadSummary();
      loadRecords();
      loadHistory();
    } catch (err) {
      addToast(err.message || 'Import confirmation failed', 'error');
    } finally {
      setImporting(false);
    }
  }

  async function handleDownloadSourceFile(batch) {
    try {
      const res = await apiRequest(`/api/datasets/history/${batch.id}/download`, { rawResponse: true });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = batch.file_name || `${batch.batch_code}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      addToast('Source dataset file downloaded', 'success');
    } catch (err) {
      addToast(err.message || 'Source file download failed', 'error');
    }
  }

  async function handleDownloadErrorReport(errors, format = 'xlsx') {
    try {
      const res = await apiRequest('/api/datasets/errors/export', {
        method: 'POST',
        body: { errors, format },
        rawResponse: true,
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `import_errors_report.${format}`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      addToast(err.message || 'Failed to download error report', 'error');
    }
  }

  async function handleRollback() {
    if (!rollbackTarget) return;
    try {
      const res = await apiRequest(`/api/datasets/history/${rollbackTarget.id}/rollback`, { method: 'POST' });
      addToast(`Rolled back ${res.batchCode} (${res.deletedCount} records removed)`, 'success');
      setRollbackTarget(null);
      loadSummary();
      loadHistory();
      loadRecords();
    } catch (err) {
      addToast(err.message || 'Rollback failed', 'error');
    }
  }

  const activeMeta = datasets.find((d) => d.key === activeDataset) || { label: activeDataset, recordCount: totalRows };
  const activeSheet = previewData?.worksheets?.[activeSheetIdx] || null;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));

  return (
    <div className="space-y-5">
      <SectionTabs tabs={SECTION_TABS.product_management} />

      <PageHeader
        title="StyleHub Dataset Management"
        subtitle="Manage independent fashion collections, RFID EPC mappings, inventory, events, and sales via validated Excel & CSV imports."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="secondary" size="sm" onClick={() => handleDownloadTemplate(activeDataset)}>
              <FileSpreadsheet className="w-4 h-4 mr-1.5" />
              Template (.xlsx)
            </Button>
            <Button variant="secondary" size="sm" onClick={() => handleDownloadTemplate('all')}>
              <Download className="w-4 h-4 mr-1.5" />
              All-Sheets Template
            </Button>
            {canExport && (
              <>
                <Button variant="secondary" size="sm" onClick={() => handleExport('xlsx')}>
                  <Download className="w-4 h-4 mr-1.5" />
                  Export Excel
                </Button>
                <Button variant="secondary" size="sm" onClick={() => handleExport('csv')}>
                  <Download className="w-4 h-4 mr-1.5" />
                  Export CSV
                </Button>
              </>
            )}
            {canImport && (
              <Button
                variant="primary"
                size="sm"
                onClick={() => {
                  setPreviewData(null);
                  setImportFile(null);
                  setImportOpen(true);
                }}
              >
                <Upload className="w-4 h-4 mr-1.5" />
                Upload Excel / CSV
              </Button>
            )}
          </div>
        }
      />

      {/* 10 Independent Dataset Selector Cards */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-2.5">
        {datasets.map((ds) => {
          const isActive = ds.key === activeDataset;
          return (
            <button
              key={ds.key}
              type="button"
              onClick={() => handleSelectDataset(ds.key)}
              className={`text-left rounded-xl border p-3 transition-all ${
                isActive
                  ? 'border-indigo-600 bg-indigo-50/70 shadow-sm ring-1 ring-indigo-600/20'
                  : 'border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/60'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">{ds.group}</span>
                <span className={`text-xs font-bold tabular-nums px-2 py-0.5 rounded-full ${isActive ? 'bg-indigo-600 text-white' : 'bg-slate-100 text-slate-700'}`}>
                  {Number(ds.recordCount || 0).toLocaleString()}
                </span>
              </div>
              <div className="mt-1.5 text-sm font-semibold text-slate-900 truncate">{ds.label}</div>
              <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                {ds.lastImportedAt ? `Imported ${new Date(ds.lastImportedAt).toLocaleDateString()}` : 'Baseline / Manual'}
              </div>
            </button>
          );
        })}
      </div>

      {/* Mode Switch + Filters */}
      <Card className="p-4">
        <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setViewMode('records')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                viewMode === 'records' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              {activeMeta.label} Records ({totalRows.toLocaleString()})
            </button>
            <button
              type="button"
              onClick={() => setViewMode('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                viewMode === 'history' ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              Import History
            </button>
          </div>

          {viewMode === 'records' && (
            <div className="relative">
              <Button variant="secondary" size="sm" onClick={() => setShowColMenu((v) => !v)}>
                <Columns className="w-3.5 h-3.5 mr-1.5" />
                Columns ({visibleColumns.length}/{columns.length})
              </Button>
              {showColMenu && (
                <div className="absolute right-0 mt-1.5 w-56 rounded-xl border border-slate-200 bg-white shadow-lg p-2 z-30 max-h-72 overflow-y-auto">
                  {columns.map((col) => {
                    const checked = !hiddenCols[`${activeDataset}:${col.key}`];
                    return (
                      <label key={col.key} className="flex items-center gap-2 px-2 py-1 text-xs text-slate-700 hover:bg-slate-50 rounded cursor-pointer">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() =>
                            setHiddenCols((prev) => ({
                              ...prev,
                              [`${activeDataset}:${col.key}`]: checked,
                            }))
                          }
                        />
                        <span>{col.label}</span>
                      </label>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </div>

        {viewMode === 'records' && (
          <>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2.5 py-3">
              <div className="relative lg:col-span-2">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => {
                    setSearch(e.target.value);
                    setPage(1);
                  }}
                  placeholder="Search SKU, Product, EPC, Transaction Ref..."
                  className={`${INPUT_CLASS} pl-9`}
                />
              </div>

              <select
                value={department}
                onChange={(e) => {
                  setDepartment(e.target.value);
                  setPage(1);
                }}
                className={INPUT_CLASS}
              >
                <option value="all">All Departments</option>
                <option value="men">Men&apos;s Collection</option>
                <option value="women">Women&apos;s Collection</option>
                <option value="boys">Boys&apos; Collection</option>
                <option value="girls">Girls&apos; Collection</option>
                <option value="baby">Baby Collection</option>
              </select>

              <select
                value={dataSource}
                onChange={(e) => {
                  setDataSource(e.target.value);
                  setPage(1);
                }}
                className={INPUT_CLASS}
              >
                <option value="all">All Data Sources</option>
                <option value="imported">Imported (Excel/CSV)</option>
                <option value="simulated">Simulated</option>
                <option value="physical">Physical Hardware</option>
                <option value="manual">Manual</option>
              </select>
            </div>

            {/* Compact Enterprise Table */}
            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50">
                  <tr>
                    {visibleColumns.map((col) => (
                      <th
                        key={col.key}
                        onClick={() => handleSort(col.key)}
                        className="px-3 py-2.5 text-left font-semibold text-slate-600 uppercase tracking-wider cursor-pointer hover:bg-slate-100 whitespace-nowrap"
                      >
                        {col.label}
                        {sortBy === col.key ? (sortDir === 'asc' ? ' ↑' : ' ↓') : ''}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 bg-white">
                  {loadingRows ? (
                    <tr>
                      <td colSpan={visibleColumns.length} className="px-4 py-8 text-center text-slate-500">
                        Loading dataset records...
                      </td>
                    </tr>
                  ) : rows.length === 0 ? (
                    <tr>
                      <td colSpan={visibleColumns.length} className="px-4 py-8 text-center text-slate-500">
                        No records match your active filters.
                      </td>
                    </tr>
                  ) : (
                    rows.map((row) => (
                      <tr
                        key={row.id}
                        onClick={() => setSelectedRecord(row)}
                        className="hover:bg-indigo-50/40 cursor-pointer transition-colors"
                      >
                        {visibleColumns.map((col) => {
                          const val = row[col.key];
                          if (col.key === 'data_source') {
                            return (
                              <td key={col.key} className="px-3 py-2 whitespace-nowrap">
                                <span className={`px-2 py-0.5 rounded-full border text-[11px] font-medium ${SOURCE_BADGE[val] || SOURCE_BADGE.manual}`}>
                                  {val || 'manual'}
                                </span>
                              </td>
                            );
                          }
                          if (col.key === 'price_inr' || col.key === 'amount') {
                            return (
                              <td key={col.key} className="px-3 py-2 whitespace-nowrap font-medium tabular-nums text-slate-900">
                                ₹{Number(val || 0).toLocaleString('en-IN')}
                              </td>
                            );
                          }
                          return (
                            <td key={col.key} className="px-3 py-2 whitespace-nowrap text-slate-700 max-w-[220px] truncate">
                              {val ?? '—'}
                            </td>
                          );
                        })}
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            {/* Pagination */}
            <div className="flex flex-wrap items-center justify-between gap-3 pt-3 text-xs text-slate-600">
              <div>
                Showing {rows.length ? (page - 1) * pageSize + 1 : 0}–{Math.min(page * pageSize, totalRows)} of {totalRows.toLocaleString()} records
              </div>
              <div className="flex items-center gap-2">
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="border border-slate-200 rounded-lg px-2 py-1 text-xs"
                >
                  <option value={25}>25 / page</option>
                  <option value={50}>50 / page</option>
                  <option value={100}>100 / page</option>
                </select>
                <Button variant="secondary" size="sm" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>
                  Prev
                </Button>
                <span className="font-medium">
                  Page {page} of {totalPages}
                </span>
                <Button variant="secondary" size="sm" disabled={page >= totalPages} onClick={() => setPage((p) => p + 1)}>
                  Next
                </Button>
              </div>
            </div>
          </>
        )}

        {viewMode === 'history' && (
          <div className="pt-3 overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-xs">
              <thead className="bg-slate-50">
                <tr>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Batch Code</th>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">File</th>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Worksheet</th>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Inserted / Updated / Rejected</th>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Status</th>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Import Date (UTC)</th>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Imported By</th>
                  <th className="px-3 py-2.5 text-left font-semibold text-slate-600">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {historyRows.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-8 text-center text-slate-500">
                      No import batches recorded for this dataset yet.
                    </td>
                  </tr>
                ) : (
                  historyRows.map((h) => (
                    <tr key={h.id}>
                      <td className="px-3 py-2 font-mono font-medium text-slate-900">{h.batch_code}</td>
                      <td className="px-3 py-2 text-slate-700">{h.file_name}</td>
                      <td className="px-3 py-2 text-slate-600">{h.worksheet_name}</td>
                      <td className="px-3 py-2 tabular-nums">
                        <span className="text-emerald-700 font-semibold">+{h.inserted_rows}</span> /{' '}
                        <span className="text-indigo-700 font-semibold">~{h.updated_rows}</span> /{' '}
                        <span className="text-rose-700 font-semibold">{h.rejected_rows} err</span>
                      </td>
                      <td className="px-3 py-2">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-medium ${
                            h.status === 'committed'
                              ? 'bg-emerald-50 text-emerald-700'
                              : h.status === 'rolled_back'
                                ? 'bg-amber-50 text-amber-700'
                                : 'bg-rose-50 text-rose-700'
                          }`}
                        >
                          {h.status}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-500">
                        {h.created_at?.slice(0, 19).replace('T', ' ') || '-'}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{h.imported_by_email || 'System'}</td>
                      <td className="px-3 py-2 flex items-center gap-2">
                        {h.storage_path && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleDownloadSourceFile(h)}
                          >
                            <Download className="w-3 h-3 mr-1" />
                            Download Source File
                          </Button>
                        )}
                        {h.rejected_rows > 0 && (
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleDownloadErrorReport(h.errors || [], 'xlsx')}
                          >
                            Errors
                          </Button>
                        )}
                        {canImport && h.status === 'committed' && (
                          <Button variant="secondary" size="sm" onClick={() => setRollbackTarget(h)}>
                            <RotateCcw className="w-3 h-3 mr-1" />
                            Rollback
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* Record Details Drawer */}
      <Drawer
        open={Boolean(selectedRecord)}
        onClose={() => setSelectedRecord(null)}
        title={`Record Details — ${selectedRecord?.sku || selectedRecord?.epc || selectedRecord?.code || selectedRecord?.id || ''}`}
      >
        {selectedRecord && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-1 gap-2">
              {Object.entries(selectedRecord).map(([k, v]) => (
                <div key={k} className="flex justify-between gap-4 py-1.5 border-b border-slate-100">
                  <span className="font-semibold text-slate-500 uppercase">{k}</span>
                  <span className="text-slate-900 text-right break-all">{v === null || v === undefined || v === '' ? '—' : String(v)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Drawer>

      {/* Excel / CSV Upload & Validation Modal */}
      <Modal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Dataset from Excel (.xlsx) or CSV"
        size="xl"
      >
        <div className="space-y-4">
          <form onSubmit={handlePreviewUpload} className="grid grid-cols-1 md:grid-cols-3 gap-3 items-end bg-slate-50 p-3 rounded-xl border border-slate-200">
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Spreadsheet File (.xlsx / .csv)</label>
              <input
                type="file"
                accept=".xlsx,.csv"
                onChange={(e) => setImportFile(e.target.files?.[0] || null)}
                className="block w-full text-xs text-slate-600 file:mr-3 file:py-1.5 file:px-3 file:rounded-lg file:border-0 file:bg-indigo-600 file:text-white file:font-semibold hover:file:bg-indigo-700"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-slate-700 mb-1">Import Mode</label>
              <select
                value={importMode}
                onChange={(e) => {
                  setImportMode(e.target.value);
                  if (previewData) handleRevalidate(null, null, e.target.value);
                }}
                className={INPUT_CLASS}
              >
                <option value="insert_only">Insert Only (Reject Duplicates)</option>
                <option value="upsert">Upsert (Allow Confirmed Overwrite)</option>
              </select>
            </div>
            <div className="flex justify-end">
              <Button type="submit" variant="primary" size="sm" disabled={importing || !importFile}>
                {importing ? 'Validating...' : 'Parse & Preview'}
              </Button>
            </div>
          </form>

          {previewData && activeSheet && (
            <div className="space-y-3">
              {/* Multi-worksheet tabs */}
              <div className="flex flex-wrap items-center gap-2 border-b border-slate-200 pb-2">
                {previewData.worksheets.map((ws, idx) => (
                  <button
                    key={ws.worksheetName}
                    type="button"
                    onClick={() => setActiveSheetIdx(idx)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold border ${
                      idx === activeSheetIdx
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                    }`}
                  >
                    {ws.worksheetName} → {ws.datasetLabel} ({ws.validRowsCount}/{ws.totalRows})
                  </button>
                ))}
              </div>

              {/* Validation summary */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 text-xs">
                <div className="p-2.5 rounded-lg bg-slate-50 border border-slate-200">
                  <div className="text-slate-500">Total Rows</div>
                  <div className="text-base font-bold text-slate-900">{activeSheet.totalRows}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200">
                  <div className="text-emerald-700 flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5" /> Valid Rows</div>
                  <div className="text-base font-bold text-emerald-800">{activeSheet.validRowsCount}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-rose-50 border border-rose-200">
                  <div className="text-rose-700 flex items-center gap-1"><XCircle className="w-3.5 h-3.5" /> Rejected Rows</div>
                  <div className="text-base font-bold text-rose-800">{activeSheet.rejectedRowsCount}</div>
                </div>
                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200">
                  <div className="text-amber-700 flex items-center gap-1"><AlertTriangle className="w-3.5 h-3.5" /> Will Overwrite</div>
                  <div className="text-base font-bold text-amber-800">{activeSheet.willOverwriteCount}</div>
                </div>
              </div>

              {/* Preview / Errors / Mapping Tabs */}
              <div className="flex items-center justify-between">
                <div className="flex gap-2">
                  {['valid', 'errors', 'mapping'].map((t) => (
                    <button
                      key={t}
                      type="button"
                      onClick={() => setPreviewTab(t)}
                      className={`px-3 py-1 rounded-lg text-xs font-semibold ${
                        previewTab === t ? 'bg-slate-900 text-white' : 'bg-slate-100 text-slate-700'
                      }`}
                    >
                      {t === 'valid' ? `Valid Preview (${activeSheet.validRowsCount})` : t === 'errors' ? `Rejected Rows (${activeSheet.rejectedRowsCount})` : 'Column Mapping'}
                    </button>
                  ))}
                </div>
                {activeSheet.rejectedRowsCount > 0 && (
                  <Button variant="secondary" size="sm" onClick={() => handleDownloadErrorReport(activeSheet.rejectedRows, 'xlsx')}>
                    <Download className="w-3.5 h-3.5 mr-1" />
                    Download Error Report
                  </Button>
                )}
              </div>

              {previewTab === 'valid' && (
                <div className="max-h-60 overflow-auto border border-slate-200 rounded-lg">
                  <table className="min-w-full text-xs divide-y divide-slate-200">
                    <thead className="bg-slate-50">
                      <tr>
                        <th className="px-2.5 py-2 text-left font-semibold">Row</th>
                        {(fieldSchemas[activeSheet.datasetKey] || []).slice(0, 8).map((f) => (
                          <th key={f.key} className="px-2.5 py-2 text-left font-semibold">{f.label}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {activeSheet.previewRows.map((r) => (
                        <tr key={r.rowNumber}>
                          <td className="px-2.5 py-1.5 text-slate-500">{r.rowNumber}</td>
                          {(fieldSchemas[activeSheet.datasetKey] || []).slice(0, 8).map((f) => (
                            <td key={f.key} className="px-2.5 py-1.5 text-slate-800 whitespace-nowrap">{r[f.key] ?? '—'}</td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {previewTab === 'errors' && (
                <div className="max-h-60 overflow-auto border border-rose-200 rounded-lg">
                  <table className="min-w-full text-xs divide-y divide-rose-100">
                    <thead className="bg-rose-50">
                      <tr>
                        <th className="px-3 py-2 text-left font-semibold text-rose-800">Row #</th>
                        <th className="px-3 py-2 text-left font-semibold text-rose-800">Validation Errors</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-rose-100">
                      {activeSheet.rejectedRows.length === 0 ? (
                        <tr>
                          <td colSpan={2} className="px-3 py-4 text-center text-slate-500">No rejected rows.</td>
                        </tr>
                      ) : (
                        activeSheet.rejectedRows.map((errRow) => (
                          <tr key={errRow.rowNumber}>
                            <td className="px-3 py-2 font-mono text-rose-700">{errRow.rowNumber}</td>
                            <td className="px-3 py-2 text-rose-700">{errRow.errors.join('; ')}</td>
                          </tr>
                        ))
                      )}
                    </tbody>
                  </table>
                </div>
              )}

              {previewTab === 'mapping' && (
                <div className="max-h-60 overflow-auto border border-slate-200 rounded-lg p-3 space-y-2">
                  <div className="text-xs text-slate-600 mb-2">Map uploaded spreadsheet columns to StyleHub database fields:</div>
                  {(fieldSchemas[activeSheet.datasetKey] || []).map((field) => (
                    <div key={field.key} className="grid grid-cols-2 gap-3 items-center text-xs">
                      <div className="font-medium text-slate-700">
                        {field.label} {field.required && <span className="text-rose-600">*</span>}
                      </div>
                      <select
                        value={activeSheet.mapping[field.key] || ''}
                        onChange={(e) => {
                          const nextMap = {
                            [activeSheet.worksheetName]: {
                              ...activeSheet.mapping,
                              [field.key]: e.target.value,
                            },
                          };
                          handleRevalidate(null, nextMap, importMode);
                        }}
                        className={INPUT_CLASS}
                      >
                        <option value="">— Unmapped —</option>
                        {activeSheet.headers.map((h) => (
                          <option key={h} value={h}>{h}</option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              )}

              {previewData.worksheets.some((w) => w.willOverwriteCount > 0) && (
                <label className="flex items-center gap-2 p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={overwriteConfirmed}
                    onChange={(e) => setOverwriteConfirmed(e.target.checked)}
                  />
                  <span>I explicitly confirm overwriting existing database records matched by SKU, EPC, or Transaction Ref.</span>
                </label>
              )}

              <div className="flex justify-end gap-2 pt-2 border-t border-slate-200">
                <Button variant="secondary" size="sm" onClick={() => setImportOpen(false)}>
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  size="sm"
                  disabled={
                    importing ||
                    previewData.worksheets.every((w) => w.validRowsCount === 0) ||
                    (previewData.worksheets.some((w) => w.willOverwriteCount > 0) && !overwriteConfirmed)
                  }
                  onClick={handleConfirmImport}
                >
                  {importing ? 'Importing...' : 'Confirm & Commit Import'}
                </Button>
              </div>
            </div>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={Boolean(rollbackTarget)}
        onCancel={() => setRollbackTarget(null)}
        onConfirm={handleRollback}
        title="Rollback Dataset Import"
        message={`Are you sure you want to roll back batch ${rollbackTarget?.batch_code}? All records inserted by this batch will be removed inside a database transaction.`}
        confirmLabel="Rollback Batch"
      />
    </div>
  );
}
