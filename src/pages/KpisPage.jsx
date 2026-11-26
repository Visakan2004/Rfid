import React, { useEffect, useState } from 'react';
import { apiRequest, buildQuery } from '../api/client.js';
import { useFilters } from '../context/FilterContext.jsx';
import {
  Card,
  DataTable,
  ErrorState,
  FilterBar,
  LoadingState,
  PageHeader,
  SectionTabs,
} from '../components/ui.jsx';

export default function KpisPage() {
  const { filters } = useFilters();
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  useEffect(() => {
    setLoading(true);
    apiRequest(`/api/analytics/executive${buildQuery(filters)}`)
      .then((res) => {
        setData(res);
        setError('');
      })
      .catch((err) => setError(err.message))
      .finally(() => setLoading(false));
  }, [filters]);

  return (
    <div className="space-y-6">
      <SectionTabs section="overview" />
      <PageHeader
        title="Fashion KPI Definitions"
        subtitle="Standardized garment interaction formulas, exact denominators, and period-over-period comparisons."
      />
      <FilterBar />
      {loading && <LoadingState message="Calculating live KPI values..." />}
      {!loading && error && <ErrorState message={error} />}
      {!loading && data && (
        <Card title="Fashion Analytics Metric Glossary" subtitle="All metrics below are calculated strictly from active Men's & Women's RFID events and sessions">
          <DataTable
            rows={data.kpis}
            enableColumnToggle={false}
            columns={[
              { key: 'title', label: 'Metric', sortable: true, render: (k) => <span className="font-semibold text-[#172033]">{k.title}</span> },
              {
                key: 'value',
                label: 'Current Value',
                align: 'right',
                render: (k) => (
                  <span className="font-semibold font-mono text-[#2563EB]">
                    {typeof k.value === 'number' ? k.value.toLocaleString() : k.value} {k.unit && typeof k.value === 'number' ? k.unit : ''}
                  </span>
                ),
              },
              {
                key: 'previousValue',
                label: 'Prior Period',
                align: 'right',
                render: (k) => (
                  <span className="font-mono text-[#64748B]">
                    {k.previousValue !== null && k.previousValue !== undefined
                      ? typeof k.previousValue === 'number'
                        ? k.previousValue.toLocaleString()
                        : k.previousValue
                      : 'N/A'}
                  </span>
                ),
              },
              {
                key: 'changePct',
                label: 'Period Change',
                align: 'right',
                render: (k) =>
                  k.changePct !== null && k.changePct !== undefined ? (
                    <span className={`font-semibold ${k.changePct >= 0 ? 'text-[#16A34A]' : 'text-[#DC2626]'}`}>
                      {k.changePct >= 0 ? `+${k.changePct}%` : `${k.changePct}%`}
                    </span>
                  ) : (
                    <span className="text-[#94A3B8]">-</span>
                  ),
              },
              { key: 'definition', label: 'Plain-English Definition', render: (k) => <span className="text-[12px] text-[#64748B]">{k.definition}</span> },
            ]}
          />
        </Card>
      )}
    </div>
  );
}
