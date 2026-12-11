import React, { useCallback, useEffect, useState } from 'react';
import { RefreshCw, Save, Trash2 } from 'lucide-react';
import { apiRequest } from '../api/client.js';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import PosIntegrationPanel from '../components/PosIntegrationPanel.jsx';
import {
  Button,
  Card,
  ConfirmDialog,
  ErrorState,
  FormField,
  INPUT_CLASS,
  LoadingState,
  PageHeader,
  SectionTabs,
} from '../components/ui.jsx';

const MODE_CATEGORIES = {
  general: ['general'],
  notifications: ['notifications'],
  analytics: ['analytics'],
  rfid: ['rfid', 'notifications'],
  retention: ['retention', 'security'],
  security: ['security'],
};

export default function SettingsPage({ mode = 'general' }) {
  const { user, refreshMe, hasPermission } = useAuth();
  const toast = useToast();
  const canManage = hasPermission('settings.manage');

  const [settings, setSettings] = useState([]);
  const [draft, setDraft] = useState({});
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [recalcBusy, setRecalcBusy] = useState(false);
  const [confirmRecalc, setConfirmRecalc] = useState(false);
  const [confirmPurge, setConfirmPurge] = useState(false);
  const [error, setError] = useState('');

  const [fullName, setFullName] = useState(user?.full_name || '');
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');

  const loadSettings = useCallback(async () => {
    if (mode === 'profile' || mode === 'pos') {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await apiRequest('/api/settings');
      setSettings(res.items || []);
      setDraft(Object.fromEntries((res.items || []).map((s) => [s.setting_key, s.setting_value])));
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [mode]);

  useEffect(() => {
    loadSettings();
  }, [loadSettings]);

  async function handleSaveSettings(e) {
    e.preventDefault();
    setSaving(true);
    try {
      await apiRequest('/api/settings', { method: 'PUT', body: { settings: draft } });
      toast.success('Settings saved', 'System configuration updated and logged.');
      loadSettings();
    } catch (err) {
      toast.error('Save failed', err.message);
    } finally {
      setSaving(false);
    }
  }

  async function handleRecalculateSessions() {
    setRecalcBusy(true);
    try {
      const res = await apiRequest('/api/analytics/recalculate-sessions', { method: 'POST' });
      toast.success(
        'Sessions recalculated',
        `Built ${res.summary.sessionsCreated} sessions from ${res.summary.processedEvents} events.`
      );
      setConfirmRecalc(false);
    } catch (err) {
      toast.error('Recalculation failed', err.message);
    } finally {
      setRecalcBusy(false);
    }
  }

  async function handleRetentionPurge() {
    try {
      const res = await apiRequest('/api/settings/retention-cleanup', { method: 'POST' });
      toast.success('Retention cleanup complete', `Removed ${res.deletedEvents} expired raw event(s).`);
      setConfirmPurge(false);
    } catch (err) {
      toast.error('Cleanup failed', err.message);
    }
  }

  async function handleProfileUpdate(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/profile', { method: 'PUT', body: { full_name: fullName } });
      await refreshMe();
      toast.success('Profile updated', 'Your display name has been updated.');
    } catch (err) {
      toast.error('Update failed', err.message);
    }
  }

  async function handlePasswordChange(e) {
    e.preventDefault();
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        body: { currentPassword, newPassword },
      });
      setCurrentPassword('');
      setNewPassword('');
      toast.success('Password changed', 'Your account password has been updated.');
    } catch (err) {
      toast.error('Password update failed', err.message);
    }
  }

  if (mode === 'pos') {
    return (
      <div className="space-y-6">
        <SectionTabs section="settings" />
        <PageHeader
          title="POS Integration"
          subtitle="Connect your Point-of-Sale system for verified sales, returns, conversion, and sell-through."
        />
        <PosIntegrationPanel />
      </div>
    );
  }

  if (mode === 'profile') {
    return (
      <div className="space-y-6">
        <SectionTabs section="settings" />
        <PageHeader title="My Profile" subtitle="Manage your display name and account security credentials." />
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <Card title="Profile Information" subtitle={`${user?.email} • ${user?.primaryRole}`}>
            <form onSubmit={handleProfileUpdate} className="space-y-4">
              <FormField label="Full Name" htmlFor="prof-name" required>
                <input id="prof-name" required value={fullName} onChange={(e) => setFullName(e.target.value)} className={INPUT_CLASS} />
              </FormField>
              <FormField label="Username" htmlFor="prof-user">
                <input id="prof-user" disabled value={user?.username || ''} className={INPUT_CLASS} />
              </FormField>
              <div className="pt-2">
                <Button type="submit">Save Profile</Button>
              </div>
            </form>
          </Card>

          <Card title="Change Password" subtitle="Update your account password securely">
            <form onSubmit={handlePasswordChange} className="space-y-4">
              <FormField label="Current Password" htmlFor="prof-curpw" required>
                <input id="prof-curpw" type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={INPUT_CLASS} />
              </FormField>
              <FormField label="New Password" htmlFor="prof-newpw" required hint="Min 8 chars, uppercase, lowercase, and numeric">
                <input id="prof-newpw" type="password" required value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={INPUT_CLASS} />
              </FormField>
              <div className="pt-2">
                <Button type="submit">Update Password</Button>
              </div>
            </form>
          </Card>
        </div>
      </div>
    );
  }

  const allowedCats = MODE_CATEGORIES[mode] || ['general'];
  const visibleSettings = settings.filter((s) => allowedCats.includes(s.category));

  const titleMap = {
    general: 'General & Store Settings',
    notifications: 'Notification Settings',
    analytics: 'Analytics & Sessionization Rules',
    rfid: 'RFID & Alert Thresholds',
    retention: 'Data Retention & Security',
    security: 'Security Settings',
  };

  return (
    <div className="space-y-6">
      <SectionTabs section="settings" />
      <PageHeader
        title={titleMap[mode] || 'Settings'}
        subtitle={canManage ? 'Configure operational thresholds and fashion analytics defaults.' : 'Read-only view (Super Admin permission required to save changes).'}
        actions={
          <>
            {canManage && mode === 'analytics' && (
              <Button variant="tertiary" icon={RefreshCw} loading={recalcBusy} onClick={() => setConfirmRecalc(true)}>
                Recalculate All Sessions
              </Button>
            )}
            {canManage && mode === 'retention' && (
              <Button variant="destructive" icon={Trash2} onClick={() => setConfirmPurge(true)}>
                Run Retention Purge
              </Button>
            )}
          </>
        }
      />

      {error && <ErrorState message={error} onRetry={loadSettings} />}

      <Card>
        {loading ? (
          <LoadingState message="Loading configuration..." />
        ) : (
          <form onSubmit={handleSaveSettings} className="space-y-6">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {visibleSettings.map((item) => (
                <div key={item.setting_key} className="p-4 rounded-xl border border-[#E2E8F0] bg-[#F8FAFC] hover:border-[#BFDBFE] transition-colors">
                  <FormField label={item.setting_key} htmlFor={`set-${item.setting_key}`} hint={item.description}>
                    {item.value_type === 'boolean' ? (
                      <select
                        id={`set-${item.setting_key}`}
                        disabled={!canManage}
                        value={draft[item.setting_key] || 'true'}
                        onChange={(e) => setDraft({ ...draft, [item.setting_key]: e.target.value })}
                        className={INPUT_CLASS}
                      >
                        <option value="true">Enabled (true)</option>
                        <option value="false">Disabled (false)</option>
                      </select>
                    ) : (
                      <input
                        id={`set-${item.setting_key}`}
                        type={item.value_type === 'number' ? 'number' : 'text'}
                        disabled={!canManage}
                        value={draft[item.setting_key] ?? ''}
                        onChange={(e) => setDraft({ ...draft, [item.setting_key]: e.target.value })}
                        className={INPUT_CLASS}
                      />
                    )}
                  </FormField>
                </div>
              ))}
            </div>

            {canManage && (
              <div className="flex justify-end pt-4 border-t border-[#F1F5F9]">
                <Button type="submit" icon={Save} loading={saving}>
                  Save Configuration
                </Button>
              </div>
            )}
          </form>
        )}
      </Card>

      <ConfirmDialog
        open={confirmRecalc}
        onClose={() => setConfirmRecalc(false)}
        onConfirm={handleRecalculateSessions}
        loading={recalcBusy}
        title="Recalculate All Dress Interaction Sessions"
        description="Replay all valid raw RFID detection events through the current sessionization rules (timeout, duplicate window, duration buckets)?"
        confirmLabel="Recalculate Sessions"
      />

      <ConfirmDialog
        open={confirmPurge}
        onClose={() => setConfirmPurge(false)}
        onConfirm={handleRetentionPurge}
        title="Purge Expired Raw Events"
        description="Permanently delete raw RFID detection events older than the configured retention window? Calculated dress sessions remain preserved."
        confirmLabel="Purge Expired Events"
        destructive
      />
    </div>
  );
}
