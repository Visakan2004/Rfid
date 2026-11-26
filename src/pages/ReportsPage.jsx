import React, { useCallback, useEffect, useState } from 'react';
import { Download, FileSpreadsheet, FileText, Printer } from 'lucide-react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useFilters } from '../context/FilterContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  Button,
  Card,
  DataTable,
  ErrorState,
  FilterBar,
  LoadingState,
  PageHeader,
  SectionTabs,
  StatusBadge,
} from '../components/ui.jsx';

const MODE_TO_TYPE = {
  daily: 'daily_interaction',
  weekly: 'weekly_interaction',
  monthly: 'monthly_interaction',
  product: 'product_performance',
  store: 'zone_performance',
  custom: 'executive_summary',
};

export default function ReportsPage({ mode = 'custom' }) {
  const { hasPermission } = useAuth();
  const { filters } = useFilters();
  const toast = useToast();
  const canExport = hasPermission('reports.export');

  const [reportType, setReportType] = useState(MODE_TO_TYPE[mode] || 'executive_summary');
  const [preview, setPreview] = useState(null);
  const [history, setHistory] = useState([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    if (MODE_TO_TYPE[mode]) setReportType(MODE_TO_TYPE[mode]);
  }, [mode]);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      if (mode === 'history') {
        const res = await apiRequest('/api/reports/history');
        setHistory(res.items || []);
      } else {
        const res = await apiRequest(`/api/reports/preview${buildQuery({ ...filters, reportType })}`);
        setPreview(res);
      }
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [mode, filters, reportType]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  async function handleExport(format) {
    setExporting(format);
    try {
      const res = await apiRequest('/api/reports/export', {
        method: 'POST',
        body: { reportType, format, filters },
        rawResponse: true,
      });
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `fashion_${reportType}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success('Report exported', `fashion_${reportType}.${format} downloaded.`);
    } catch (err) {
      toast.error('Export failed', err.message);
    } finally {
      setExporting('');
    }
  }

  return (
    <div className="space-y-6">
      <SectionTabs section="reports" />
      <PageHeader
        title={mode === 'history' ? 'Export History' : 'Fashion Analytics Reports'}
        subtitle={
          mode === 'history'
            ? "Audit log of generated Men's & Women's fashion analytics exports."
            : 'Preview fashion engagement metrics and export formatted PDF, Excel, or CSV reports.'
        }
        actions={
          mode !== 'history' && (
            <>
              <select
                aria-label="Report template"
                value={reportType}
                onChange={(e) => setReportType(e.target.value)}
                className="h-9 px-3 text-[13px] font-medium bg-white border border-[#E2E8F0] rounded-lg text-[#172033] hover:border-[#2563EB] focus:outline-none focus:border-[#2563EB] transition-colors"
              >
                <option value="executive_summary">Fashion Interaction Summary</option>
                <option value="department_comparison">Men&apos;s vs Women&apos;s Comparison Report</option>
                <option value="daily_interaction">Daily Fashion Report</option>
                <option value="weekly_interaction">Weekly Fashion Report</option>
                <option value="monthly_interaction">Monthly Fashion Report</option>
                <option value="product_performance">Product Performance &amp; Attribute Report</option>
                <option value="zone_performance">Boutique Zone Report</option>
                <option value="reader_performance">RFID Reader Performance Report</option>
                <option value="duration_report">Interaction Duration Report</option>
                <option value="peak_hour">Peak Shopping Hour Report</option>
                <option value="overhead_zone_activity">Overhead RFID — Zone Activity Report</option>
                <option value="overhead_product_movement">Overhead RFID — Product Movement Report</option>
                <option value="overhead_fitting_room">Overhead RFID — Fitting Room Report</option>
                <option value="overhead_detection_summary">Overhead RFID — Reader Summary Report</option>
              </select>
              {canExport && (
                <>
                  <Button variant="secondary" icon={FileText} loading={exporting === 'pdf'} onClick={() => handleExport('pdf')}>
                    PDF
                  </Button>
                  <Button variant="secondary" icon={FileSpreadsheet} loading={exporting === 'xlsx'} onClick={() => handleExport('xlsx')}>
                    Excel
                  </Button>
                  <Button variant="primary" icon={Download} loading={exporting === 'csv'} onClick={() => handleExport('csv')}>
                    CSV
                  </Button>
                </>
              )}
              <Button variant="ghost" icon={Printer} onClick={() => window.print()}>
                Print
              </Button>
            </>
          )
        }
      />

      {mode !== 'history' && <FilterBar />}
      {error && <ErrorState message={error} onRetry={loadData} />}

      {mode === 'history' ? (
        <Card>
          {loading ? (
            <LoadingState message="Loading export history..." />
          ) : (
            <DataTable
              rows={history}
              columns={[
                { key: 'title', label: 'Report Title', sortable: true, render: (r) => <span className="font-medium text-[#172033]">{r.title}</span> },
                { key: 'format', label: 'Format', render: (r) => <StatusBadge status="info" label={r.format.toUpperCase()} /> },
                { key: 'row_count', label: 'Rows', align: 'right', sortable: true },
                { key: 'generated_by_name', label: 'Generated By' },
                { key: 'created_at', label: 'Timestamp (UTC)', sortable: true, render: (r) => <span className="text-[12px] text-[#64748B]">{r.created_at?.slice(0, 19).replace('T', ' ')}</span> },
              ]}
            />
          )}
        </Card>
      ) : (
        <Card>
          {loading ? (
            <LoadingState message="Compiling dress report preview..." />
          ) : preview ? (
            <div className="space-y-6">
              <div className="pb-4 border-b border-[#F1F5F9] flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[18px] font-semibold text-[#172033]">{preview.title}</h2>
                  <p className="text-[12px] text-[#64748B] mt-0.5">
                    Reporting period: {preview.range.startIso.slice(0, 10)} to {preview.range.endIso.slice(0, 10)} • Collection: {filters.department === 'men' ? "Men's Wear" : filters.department === 'women' ? "Women's Wear" : "All Men's & Women's Wear"}
                  </p>
                </div>
                <span className="text-[12px] text-[#94A3B8]">
                  Generated: {preview.generatedAt.slice(0, 19).replace('T', ' ')} UTC
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                {preview.kpis.slice(0, 4).map((k) => (
                  <div key={k.id} className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                    <div className="text-[12px] text-[#64748B]">{k.title}</div>
                    <div className="text-[24px] font-semibold text-[#172033] mt-1 tabular-nums">
                      {typeof k.value === 'number' ? k.value.toLocaleString() : k.value} {k.unit && typeof k.value === 'number' ? k.unit : ''}
                    </div>
                  </div>
                ))}
              </div>

              <DataTable
                enableColumnToggle={false}
                rows={preview.rows.map((row, idx) => {
                  const obj = { id: idx };
                  preview.columns.forEach((col, ci) => {
                    obj[`col_${ci}`] = row[ci];
                  });
                  return obj;
                })}
                columns={preview.columns.map((col, ci) => ({
                  key: `col_${ci}`,
                  label: col,
                }))}
              />
            </div>
          ) : null}
        </Card>
      )}
    </div>
  );
}
