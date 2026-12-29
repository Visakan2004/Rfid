import PDFDocument from 'pdfkit';
import ExcelJS from 'exceljs';
import { ensureAsyncDb } from '../db/connection.js';
import { recordAudit } from './auditService.js';
import { DEPARTMENT_LABELS } from '../utils/catalogueTaxonomy.js';

export function createReportService(db, analyticsService, overheadRfidService = null) {
  const adb = ensureAsyncDb(db);
  async function buildReportDataset({ reportType, filters, authUser }) {
    const generatedAt = new Date().toISOString();

    if (reportType.startsWith('overhead_') && overheadRfidService) {
      const oh = await overheadRfidService.getOverheadAnalytics(filters, authUser);
      const ohTitleMap = {
        overhead_zone_activity: 'Overhead RFID — Zone Activity Report (SkaniXa ZX-OH)',
        overhead_product_movement: 'Overhead RFID — Product Movement Report',
        overhead_fitting_room: 'Overhead RFID — Fitting Room Analytics Report',
        overhead_detection_summary: 'Overhead RFID — Detection & Reader Summary Report',
      };
      const title = ohTitleMap[reportType] || 'Overhead RFID Intelligence Report';
      let columns = [];
      let rows = [];

      if (reportType === 'overhead_product_movement') {
        columns = ['From Zone', 'To Zone', 'Transitions', "Men's", "Women's", 'Avg Dwell (s)'];
        rows = (oh.movement?.transitionMatrix || []).map((m) => [
          m.from_zone, m.to_zone, m.transitions, m.men_transitions, m.women_transitions, m.avg_dwell_sec,
        ]);
      } else if (reportType === 'overhead_fitting_room') {
        columns = ['SKU', 'Product Name', 'Department', 'Category', 'Fitting Room Events', 'Traced Entries', 'Avg Dwell (s)'];
        rows = (oh.fittingRoom?.topItems || []).map((it) => [
          it.sku, it.name, DEPARTMENT_LABELS[it.department] || it.department, it.category_name, it.trial_events, it.traced_entries, it.avg_dwell_sec,
        ]);
      } else if (reportType === 'overhead_detection_summary') {
        columns = ['Reader Code', 'Reader Name', 'Model', 'Primary Zone', 'Store', 'Status', 'Detections', 'Unique Products', 'Avg Dwell (s)'];
        rows = (oh.zonePerformance?.readerPerformance || []).map((r) => [
          r.reader_code, r.name, r.model, r.primary_zone_name || '-', r.store_name, r.status, r.detections, r.unique_products, r.avg_dwell_sec,
        ]);
      } else {
        columns = ['Zone Code', 'Zone Name', 'Store', 'Type', 'Detections', 'Unique Products', 'Avg Dwell (s)', 'Reader Status', 'Last Activity'];
        rows = (oh.zonesOverview || []).map((z) => [
          z.code, z.name, z.store_name, z.zone_type, z.detection_count, z.unique_products, z.avg_dwell_sec, z.reader_status, z.last_detected_at || '-',
        ]);
      }

      return {
        title,
        reportType,
        generatedAt,
        filters,
        range: oh.range,
        kpis: oh.kpis,
        insights: [
          {
            title: 'Hardware Reference',
            summary: `${oh.hardwareReference.vendor} ${oh.hardwareReference.model} — ${oh.hardwareReference.positioningDisclaimer}`,
          },
          {
            title: 'Fitting Room Zone Activity',
            summary: `Entries: ${oh.fittingRoom.summary.entries}, Exits: ${oh.fittingRoom.summary.exits}, Returned to Display: ${oh.fittingRoom.summary.returnedToDisplay}, Avg Dwell: ${oh.fittingRoom.summary.avgDwellSec}s.`,
          },
        ],
        dataNotice: oh.dataNotice,
        columns,
        rows,
      };
    }

    const exec = await analyticsService.getExecutiveDashboard(filters, authUser);
    const prod = await analyticsService.getProductIntelligence(filters, authUser);
    const zones = await analyticsService.getStoreZoneIntelligence(filters, authUser);
    const bi = await analyticsService.getBusinessIntelligence(filters, authUser);

    const titleMap = {
      executive_summary: 'Fashion Customer Interaction Summary Report',
      daily_interaction: 'Daily Fashion Interaction Report',
      weekly_interaction: 'Weekly Fashion Interaction Report',
      monthly_interaction: 'Monthly Fashion Interaction Report',
      product_performance: 'Fashion Product & Category Performance Report',
      department_comparison: "Men's vs Women's Department Comparison Report",
      zone_performance: 'Logical Zone Engagement Report',
      reader_performance: 'RFID Reader Performance Report',
      rfid_events: 'RFID Detection Events Report',
      interaction_outcomes: 'Interaction Outcomes Report (SOLD / TRIED / RETURNED / UNCLASSIFIED)',
      simulation_report: 'Simulation Runs & Pipeline Report',
      duration_report: 'Fashion Interaction Duration Report',
      peak_hour: 'Peak Activity Hour Report',
      custom: 'Custom Fashion Analytics Report',
    };

    const title = titleMap[reportType] || 'Fashion Analytics Report';

    let columns = [];
    let rows = [];

    if (reportType === 'product_performance') {
      columns = ['Rank', 'SKU', 'Product Name', 'Department', 'Category', 'Subcategory', 'Size', 'Colour', 'Sessions', 'Reads', 'Avg Duration (s)', 'Share (%)', 'Growth (%)'];
      rows = prod.products.map((p) => [
        p.rank,
        p.sku,
        p.name,
        DEPARTMENT_LABELS[p.department] || p.department,
        p.category_name || '-',
        p.subcategory || p.dress_type || '-',
        p.size || p.dress_size || '-',
        p.color || p.dress_color || '-',
        p.sessions,
        p.detections,
        p.avg_duration_sec,
        p.engagementSharePct,
        p.growthPct ?? 'N/A',
      ]);
    } else if (reportType === 'department_comparison') {
      const catRows = exec.departmentComparison?.categoryComparison || [];
      columns = ['Department', 'Category', 'Sessions', 'Reads', 'Avg Duration (s)', 'Share (%)'];
      const tot = exec.kpis?.find((k) => k.id === 'total_sessions')?.value || 1;
      rows = catRows.map((c) => [
        DEPARTMENT_LABELS[c.department] || c.department,
        c.category_name,
        c.sessions,
        c.detections,
        c.avg_duration_sec,
        tot > 0 ? Number(((c.sessions / tot) * 100).toFixed(1)) : 0,
      ]);
    } else if (reportType === 'zone_performance') {
      columns = ['Zone Code', 'Zone Name', 'Store', 'Type', 'Fashion Sessions', 'Avg Duration (s)', 'Share (%)', 'Peak Hour'];
      rows = zones.zones.map((z) => [
        z.code, z.name, z.store_name, z.zone_type, z.sessions, z.avg_duration_sec, z.engagementSharePct, z.peakHour,
      ]);
    } else if (reportType === 'reader_performance') {
      const readers = await adb.all(`
        SELECT r.reader_code, r.name, r.model, r.status, r.total_events, r.last_heartbeat_at,
               st.name AS store_name, z.name AS zone_name, r.is_live_hardware
        FROM rfid_readers r
        LEFT JOIN stores st ON st.id = r.store_id
        LEFT JOIN store_zones z ON z.id = r.store_zone_id
        WHERE r.deleted_at IS NULL
        ORDER BY r.total_events DESC
      `);
      columns = ['Reader Code', 'Name', 'Model', 'Store', 'Zone', 'Status', 'Mode', 'Total Events', 'Last Heartbeat'];
      rows = readers.map((r) => [
        r.reader_code, r.name, r.model, r.store_name || '-', r.zone_name || '-', r.status,
        r.is_live_hardware ? 'Live Hardware' : 'Simulated', r.total_events, r.last_heartbeat_at || 'Never',
      ]);
    } else if (reportType === 'rfid_events') {
      const scoped = analyticsService.applyUserStoreScope(filters, authUser);
      const clauses = ['e.event_timestamp >= ?', 'e.event_timestamp <= ?'];
      const params = [exec.range.startIso, exec.range.endIso];
      if (scoped.storeId) {
        clauses.push('e.store_id = ?');
        params.push(scoped.storeId);
      }
      if (scoped.zoneId) {
        clauses.push('e.store_zone_id = ?');
        params.push(scoped.zoneId);
      }
      if (scoped.dataSource === 'simulated') {
        clauses.push("e.pipeline = 'synthetic'");
      } else if (scoped.dataSource === 'live' || scoped.dataSource === 'physical') {
        clauses.push("e.pipeline = 'physical'");
      }
      const evRows = await adb.all(`
        SELECT e.event_uid, e.tag_epc, e.reader_code, e.event_type, e.status, e.rssi,
               e.event_timestamp, e.data_source_label,
               COALESCE(p.sku, '-') AS sku, COALESCE(p.name, 'Unmapped') AS product_name,
               COALESCE(z.code || ' ' || z.name, '-') AS zone_label
        FROM rfid_events e
        LEFT JOIN products p ON p.id = e.product_id
        LEFT JOIN store_zones z ON z.id = e.store_zone_id
        WHERE ${clauses.join(' AND ')}
        ORDER BY e.event_timestamp DESC
        LIMIT 500
      `, params);
      columns = ['Event ID', 'Timestamp (UTC)', 'EPC', 'SKU', 'Product', 'Zone', 'Reader', 'Type', 'Status', 'RSSI', 'Source'];
      rows = evRows.map((e) => [
        e.event_uid, e.event_timestamp, e.tag_epc, e.sku, e.product_name, e.zone_label, e.reader_code,
        e.event_type, e.status, e.rssi ?? '-', e.data_source_label || 'SIMULATED',
      ]);
    } else if (reportType === 'interaction_outcomes') {
      const inter = await analyticsService.getInteractionAnalytics({ ...filters, page: 1, pageSize: 100 }, authUser);
      columns = ['Session Code', 'SKU', 'Garment', 'Department', 'Zone', 'Duration (s)', 'Reads', 'Outcome', 'Outcome Evidence', 'Source', 'Started (UTC)'];
      rows = (inter.sessions?.items || []).map((s) => [
        s.session_code, s.product_sku || '-', s.product_name,
        DEPARTMENT_LABELS[s.department] || s.department,
        s.zone_name || '-', s.duration_sec, s.detection_count,
        s.outcome || 'UNCLASSIFIED', s.outcome_reason || '-',
        s.pipeline === 'physical' ? 'PHYSICAL_SKANIXA' : 'SIMULATED',
        s.first_detected_at,
      ]);
    } else if (reportType === 'simulation_report') {
      const simRuns = await adb.all(`
        SELECT run_code, CASE WHEN is_baseline = 1 THEN '30-Day Baseline' ELSE 'Studio Run' END AS kind,
               status, scenario, seed, speed, signal_loss_threshold_sec, return_threshold_sec,
               events_generated, events_processed, progress_pct, started_at, stopped_at
        FROM simulation_runs
        ORDER BY id DESC
        LIMIT 100
      `);
      columns = ['Run Code', 'Type', 'Status', 'Scenario', 'Seed', 'Speed', 'Signal-Loss (s)', 'Return Rule (s)', 'Events Processed', 'Progress (%)', 'Started (UTC)'];
      rows = simRuns.map((r) => [
        r.run_code, r.kind, r.status, r.scenario, r.seed, `${r.speed}x`,
        r.signal_loss_threshold_sec, r.return_threshold_sec, r.events_processed, r.progress_pct, r.started_at || '-',
      ]);
    } else if (reportType === 'peak_hour') {
      columns = ['Hour (UTC)', 'Qualified Fashion Sessions'];
      rows = bi.peakHours.map((h) => [h.label, h.sessions]);
    } else if (reportType === 'duration_report') {
      columns = ['Duration Bucket', 'Qualified Fashion Sessions'];
      rows = exec.charts.durationDistribution.map((d) => [d.label, d.count]);
    } else {
      const series = reportType === 'weekly_interaction'
        ? bi.trends.weekly
        : reportType === 'monthly_interaction'
          ? bi.trends.monthly
          : bi.trends.daily;
      columns = ['Period', 'Qualified Fashion Sessions', 'Avg Duration (s)'];
      rows = series.map((d) => [d.period, d.sessions, d.avg_duration_sec]);
    }

    return {
      title,
      reportType,
      generatedAt,
      filters,
      range: exec.range,
      kpis: exec.kpis,
      insights: exec.insights,
      dataNotice: exec.dataNotice,
      columns,
      rows,
    };
  }

  async function recordReportHistory({ title, reportType, format, filters, summary, rowCount, userId, fileName }) {
    const row = await adb.get(`
      INSERT INTO reports (title, report_type, format, filters_json, summary_json, row_count, generated_by, file_name)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      RETURNING id
    `, [
      title,
      reportType,
      format,
      JSON.stringify(filters || {}),
      JSON.stringify(summary || {}),
      rowCount,
      userId,
      fileName
    ]);
    return Number(row.id);
  }

  async function exportCsv(dataset, { user, ipAddress }) {
    const escapeCell = (val) => {
      const str = String(val ?? '');
      if (str.includes(',') || str.includes('"') || str.includes('\n')) {
        return `"${str.replaceAll('"', '""')}"`;
      }
      return str;
    };

    const lines = [
      `# ${dataset.title}`,
      `# Generated: ${dataset.generatedAt}`,
      `# Date Range: ${dataset.range.startIso} to ${dataset.range.endIso}`,
      dataset.columns.map(escapeCell).join(','),
      ...dataset.rows.map((r) => r.map(escapeCell).join(',')),
    ];

    const fileName = `${dataset.reportType}_${Date.now()}.csv`;
    const reportId = await recordReportHistory({
      title: dataset.title,
      reportType: dataset.reportType,
      format: 'csv',
      filters: dataset.filters,
      summary: { kpiCount: dataset.kpis.length },
      rowCount: dataset.rows.length,
      userId: user.id,
      fileName,
    });
    await recordAudit(db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'report.exported',
      resourceType: 'report',
      ipAddress,
      metadata: { reportType: dataset.reportType, format: 'csv', rows: dataset.rows.length },
    });

    return { reportId, fileName, buffer: Buffer.from(lines.join('\r\n'), 'utf8') };
  }

  async function exportExcel(dataset, { user, ipAddress }) {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'RetailPulse Fashion Analytics';
    workbook.created = new Date();

    const summarySheet = workbook.addWorksheet('Executive Summary');
    summarySheet.addRow([dataset.title]);
    summarySheet.getRow(1).font = { bold: true, size: 14 };
    summarySheet.addRow(['Generated At', dataset.generatedAt]);
    summarySheet.addRow(['Date Range', `${dataset.range.startIso} to ${dataset.range.endIso}`]);
    summarySheet.addRow([]);
    summarySheet.addRow(['KPI', 'Current Value', 'Previous Value', 'Change %', 'Definition']);
    summarySheet.getRow(5).font = { bold: true };
    for (const kpi of dataset.kpis) {
      const displayVal = kpi.value === null || kpi.value === undefined ? 'N/A' : kpi.value;
      summarySheet.addRow([
        kpi.title,
        kpi.subValue ? `${displayVal} (${kpi.subValue})` : displayVal,
        kpi.previousValue ?? '-',
        kpi.changePct !== null && kpi.changePct !== undefined ? `${kpi.changePct}%` : '-',
        kpi.definition,
      ]);
    }
    summarySheet.columns.forEach((col) => { col.width = 28; });

    const dataSheet = workbook.addWorksheet('Analytics Data');
    dataSheet.addRow(dataset.columns);
    dataSheet.getRow(1).font = { bold: true };
    for (const row of dataset.rows) {
      dataSheet.addRow(row);
    }
    dataSheet.columns.forEach((col) => { col.width = 22; });

    const fileName = `${dataset.reportType}_${Date.now()}.xlsx`;
    const buffer = Buffer.from(await workbook.xlsx.writeBuffer());

    const reportId = await recordReportHistory({
      title: dataset.title,
      reportType: dataset.reportType,
      format: 'xlsx',
      filters: dataset.filters,
      summary: { kpiCount: dataset.kpis.length },
      rowCount: dataset.rows.length,
      userId: user.id,
      fileName,
    });
    await recordAudit(db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'report.exported',
      resourceType: 'report',
      ipAddress,
      metadata: { reportType: dataset.reportType, format: 'xlsx', rows: dataset.rows.length },
    });

    return { reportId, fileName, buffer };
  }

  async function exportPdf(dataset, { user, ipAddress }) {
    const fileName = `${dataset.reportType}_${Date.now()}.pdf`;
    const buffer = await new Promise((resolve, reject) => {
      const doc = new PDFDocument({ margin: 40, size: 'A4' });
      const chunks = [];
      doc.on('data', (c) => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      doc.fillColor('#172033').fontSize(18).text(dataset.title);
      doc.moveDown(0.3);
      doc.fillColor('#64748B').fontSize(9).text(`Generated: ${dataset.generatedAt} | Window: ${dataset.range.startIso.slice(0, 10)} to ${dataset.range.endIso.slice(0, 10)}`);
      if (dataset.dataNotice?.containsSimulatedData) {
        const simCnt = dataset.dataNotice.simulatedSessionsCount ?? dataset.dataNotice.simulatedDetectionsCount ?? 0;
        doc.fillColor('#D97706').fontSize(9).text(`Notice: Includes ${simCnt} simulated RFID records.`);
      }
      doc.moveDown(1);

      doc.fillColor('#2563EB').fontSize(12).text('KPI Summary');
      doc.moveDown(0.4);
      for (const kpi of dataset.kpis) {
        const rawVal = kpi.value === null || kpi.value === undefined ? 'N/A' : kpi.value;
        const val = kpi.subValue ? `${rawVal} (${kpi.subValue})` : (kpi.value === null || kpi.value === undefined ? 'N/A' : `${kpi.value} ${kpi.unit || ''}`.trim());
        const chg = kpi.changePct !== null && kpi.changePct !== undefined ? ` | Change: ${kpi.changePct}%` : '';
        doc.fillColor('#172033').fontSize(9.5).text(`- ${kpi.title}: ${val}${chg}`);
      }

      doc.moveDown(1);
      doc.fillColor('#2563EB').fontSize(12).text('Key Analytical Insights');
      doc.moveDown(0.4);
      for (const ins of dataset.insights) {
        doc.fillColor('#172033').fontSize(9.5).text(`- ${ins.title}: ${ins.summary}`);
      }

      doc.moveDown(1);
      doc.fillColor('#2563EB').fontSize(12).text(`Detailed Breakdown (${dataset.rows.length} rows)`);
      doc.moveDown(0.4);
      doc.fillColor('#64748B').fontSize(8.5).text(dataset.columns.join('  |  '));
      doc.moveDown(0.2);

      for (const row of dataset.rows.slice(0, 40)) {
        doc.fillColor('#172033').fontSize(8).text(row.map((v) => String(v ?? '')).join('  |  '));
      }
      if (dataset.rows.length > 40) {
        doc.moveDown(0.3).fillColor('#64748B').fontSize(8).text(`... ${dataset.rows.length - 40} additional rows omitted in PDF summary. Export CSV or Excel for full dataset.`);
      }

      doc.end();
    });

    const reportId = await recordReportHistory({
      title: dataset.title,
      reportType: dataset.reportType,
      format: 'pdf',
      filters: dataset.filters,
      summary: { kpiCount: dataset.kpis.length },
      rowCount: dataset.rows.length,
      userId: user.id,
      fileName,
    });
    await recordAudit(db, {
      actorUserId: user.id,
      actorEmail: user.email,
      action: 'report.exported',
      resourceType: 'report',
      ipAddress,
      metadata: { reportType: dataset.reportType, format: 'pdf', rows: dataset.rows.length },
    });

    return { reportId, fileName, buffer };
  }

  return {
    buildReportDataset,
    exportCsv,
    exportExcel,
    exportPdf,
  };
}
