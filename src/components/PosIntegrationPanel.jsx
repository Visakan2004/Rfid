import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Copy, Link2, RefreshCw, Save, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import {
  Button,
  Card,
  EmptyState,
  ErrorState,
  FormField,
  INPUT_CLASS,
  LoadingState,
  StatusBadge,
} from './ui.jsx';

const PROVIDERS = [
  { value: 'none', label: 'Not Integrated (RFID Telemetry Only)' },
  { value: 'shopify_pos', label: 'Shopify POS' },
  { value: 'square_pos', label: 'Square POS' },
  { value: 'lightspeed', label: 'Lightspeed Retail' },
  { value: 'clover', label: 'Clover POS' },
  { value: 'custom_webhook', label: 'Custom ERP / POS Webhook' },
];

export default function PosIntegrationPanel() {
  const { hasPermission } = useAuth();
  const toast = useToast();
  const canManage = hasPermission('settings.manage');

  const [status, setStatus] = useState(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    provider: 'none',
    apiEndpoint: '',
    storeExternalId: '',
    apiKey: '',
    webhookSecret: '',
    syncReturns: true,
    autoSyncEnabled: true,
  });
  const [mapDrafts, setMapDrafts] = useState({});

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/pos/status');
      setStatus(res);
      setForm({
        provider: res.provider || 'none',
        apiEndpoint: res.apiEndpoint || '',
        storeExternalId: res.storeExternalId || '',
        apiKey: res.maskedApiKey || '',
        webhookSecret: res.maskedWebhookSecret || '',
        syncReturns: res.syncReturns !== false,
        autoSyncEnabled: res.autoSyncEnabled !== false,
      });
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await apiRequest('/api/pos/config', { method: 'PUT', body: form });
      setStatus(res);
      toast.success('POS configuration saved', 'POS integration settings and credentials updated.');
    } catch (err) {
      toast.error('Save failed', err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleSync() {
    setSyncing(true);
    try {
      const res = await apiRequest('/api/pos/sync', { method: 'POST', body: {} });
      setStatus(res.status);
      toast.success('POS sync complete', res.message);
    } catch (err) {
      toast.error('Sync failed', err.message);
    } finally {
      setSyncing(false);
    }
  }

  async function handleMapTransaction(txId) {
    const val = (mapDrafts[txId] || '').trim();
    if (!val) return;
    const isEpc = /^[0-9A-Fa-f]{12,}$/.test(val);
    try {
      const res = await apiRequest(`/api/pos/transactions/${txId}/map`, {
        method: 'PUT',
        body: isEpc ? { epc: val } : { sku: val },
      });
      setStatus(res.status);
      toast.success('Transaction mapped', `Linked POS transaction #${txId} to ${val}.`);
    } catch (err) {
      toast.error('Mapping failed', err.message);
    }
  }

  if (loading) return <LoadingState message="Loading POS integration status..." />;
  if (error) return <ErrorState message={error} onRetry={loadStatus} />;

  const webhookFullUrl = `${window.location.origin}${status?.webhookEndpoint || '/api/pos/webhook'}`;

  return (
    <div className="space-y-5">
      {/* Integration Health Monitoring */}
      <Card
        title="POS Integration Health & Data Freshness"
        subtitle="Real-time status of verified POS sales, returns, and EPC/SKU reconciliation"
        action={
          <div className="flex items-center gap-2">
            <StatusBadge
              status={status?.configured ? (status.healthStatus === 'connected' ? 'online' : 'warning') : 'disconnected'}
              label={status?.configured ? (status.healthStatus === 'connected' ? 'Connected' : status.healthStatus) : 'Not Integrated'}
            />
            {canManage && (
              <Button variant="secondary" size="sm" icon={RefreshCw} loading={syncing} onClick={handleSync}>
                Sync Transactions
              </Button>
            )}
          </div>
        }
      >
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
          <div className="p-3 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0]">
            <div className="text-[11px] text-[#64748B]">Verified POS Sales</div>
            <div className="text-[20px] font-bold text-[#15803D] tabular-nums">{status?.metrics?.verifiedSalesCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0]">
            <div className="text-[11px] text-[#64748B]">Verified Returns</div>
            <div className="text-[20px] font-bold text-[#B45309] tabular-nums">{status?.metrics?.verifiedReturnsCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0]">
            <div className="text-[11px] text-[#64748B]">Unmatched Transactions</div>
            <div className="text-[20px] font-bold text-[#DC2626] tabular-nums">{status?.metrics?.unmatchedTransactionsCount ?? 0}</div>
          </div>
          <div className="p-3 rounded-lg bg-[#F4F7FB] border border-[#E2E8F0]">
            <div className="text-[11px] text-[#64748B]">Last Sync</div>
            <div className="text-[12px] font-mono font-semibold text-[#14233B] mt-1">
              {status?.freshness?.lastSyncAt ? status.freshness.lastSyncAt.slice(0, 19).replace('T', ' ') : 'Never'}
            </div>
          </div>
        </div>
      </Card>

      {/* POS Provider & Credentials Configuration */}
      <Card
        title="POS Provider & API Configuration"
        subtitle="Connect your Point-of-Sale provider to enable Verified Units Sold, Revenue, Try-on Conversion, and Sell-through Rate"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <FormField label="POS Provider">
              <select
                value={form.provider}
                onChange={(e) => setForm({ ...form, provider: e.target.value })}
                disabled={!canManage}
                className={INPUT_CLASS}
              >
                {PROVIDERS.map((p) => (
                  <option key={p.value} value={p.value}>{p.label}</option>
                ))}
              </select>
            </FormField>

            <FormField label="External Store / Location ID">
              <input
                type="text"
                value={form.storeExternalId}
                onChange={(e) => setForm({ ...form, storeExternalId: e.target.value })}
                disabled={!canManage}
                placeholder="e.g. NYC-FLAGSHIP-01"
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="POS API Endpoint URL">
              <input
                type="url"
                value={form.apiEndpoint}
                onChange={(e) => setForm({ ...form, apiEndpoint: e.target.value })}
                disabled={!canManage}
                placeholder="https://api.pos-provider.com/v1/transactions"
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="API Key / Access Token">
              <input
                type="password"
                value={form.apiKey}
                onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
                disabled={!canManage}
                placeholder="Enter POS API key"
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="Webhook Signing Secret (x-pos-webhook-secret)">
              <input
                type="password"
                value={form.webhookSecret}
                onChange={(e) => setForm({ ...form, webhookSecret: e.target.value })}
                disabled={!canManage}
                placeholder="Auto-generated on save if blank"
                className={INPUT_CLASS}
              />
            </FormField>

            <FormField label="Webhook Endpoint URL">
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  readOnly
                  value={webhookFullUrl}
                  className={`${INPUT_CLASS} font-mono text-[12px] bg-[#F4F7FB]`}
                />
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  icon={Copy}
                  onClick={() => {
                    navigator.clipboard?.writeText(webhookFullUrl);
                    toast.success('Copied', 'Webhook endpoint copied to clipboard.');
                  }}
                >
                  Copy
                </Button>
              </div>
            </FormField>
          </div>

          <div className="flex flex-wrap items-center gap-6 pt-2 text-[12.5px] text-[#14233B]">
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.syncReturns}
                onChange={(e) => setForm({ ...form, syncReturns: e.target.checked })}
                disabled={!canManage}
                className="rounded border-[#CBD5E1] text-[#245CE2]"
              />
              <span>Synchronize refunds & financial returns</span>
            </label>
            <label className="inline-flex items-center gap-2 cursor-pointer">
              <input
                type="checkbox"
                checked={form.autoSyncEnabled}
                onChange={(e) => setForm({ ...form, autoSyncEnabled: e.target.checked })}
                disabled={!canManage}
                className="rounded border-[#CBD5E1] text-[#245CE2]"
              />
              <span>Enable automatic transaction synchronization</span>
            </label>
          </div>

          {canManage && (
            <div className="flex justify-end pt-2 border-t border-[#F1F5F9]">
              <Button type="submit" variant="primary" icon={Save} loading={saving}>
                Save POS Configuration
              </Button>
            </div>
          )}
        </form>
      </Card>

      {/* EPC / SKU Mapping for Unmatched Transactions */}
      <Card
        title="Unmatched POS Transactions & EPC/SKU Mapping"
        subtitle="Verified POS transactions that could not be matched automatically to an RFID EPC or catalog SKU"
      >
        {(status?.unmatchedTransactions || []).length === 0 ? (
          <EmptyState
            compact
            icon={CheckCircle2}
            title="No unmatched POS transactions"
            description="All verified POS transactions are mapped to catalog SKUs and RFID tags (or no verified POS transactions have been ingested yet)."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-[12px]">
              <thead>
                <tr className="border-b border-[#E2E8F0] text-[#64748B]">
                  <th className="py-2 pr-3 font-semibold">Transaction Ref</th>
                  <th className="py-2 pr-3 font-semibold">Timestamp</th>
                  <th className="py-2 pr-3 font-semibold text-right">Qty</th>
                  <th className="py-2 pr-3 font-semibold text-right">Amount</th>
                  <th className="py-2 font-semibold">Map to SKU or EPC</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#F1F5F9]">
                {status.unmatchedTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="py-2 pr-3 font-mono font-medium text-[#14233B]">{tx.transaction_ref}</td>
                    <td className="py-2 pr-3 font-mono text-[#64748B]">{tx.purchased_at?.slice(0, 19).replace('T', ' ')}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">{tx.quantity}</td>
                    <td className="py-2 pr-3 text-right tabular-nums">${tx.amount}</td>
                    <td className="py-2">
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          value={mapDrafts[tx.id] || ''}
                          onChange={(e) => setMapDrafts((prev) => ({ ...prev, [tx.id]: e.target.value }))}
                          placeholder="Enter SKU or EPC..."
                          className="h-8 px-2.5 text-[12px] border border-[#E2E8F0] rounded-lg bg-white text-[#14233B]"
                        />
                        <Button size="sm" variant="secondary" icon={Link2} onClick={() => handleMapTransaction(tx.id)}>
                          Map
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}
