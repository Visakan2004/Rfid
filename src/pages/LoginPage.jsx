import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Mail,
  ShieldCheck,
  TrendingUp,
} from 'lucide-react';
import { useAuth } from '../context/AuthContext.jsx';
import { useToast } from '../context/ToastContext.jsx';
import { apiRequest } from '../api/client.js';
import { Button, FormField, INPUT_CLASS, Modal } from '../components/ui.jsx';
import { BrandLogo } from '../components/BrandLogo.jsx';

export default function LoginPage() {
  const { login } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [fieldErrors, setFieldErrors] = useState({});

  const [forgotOpen, setForgotOpen] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [resetStep, setResetStep] = useState('request');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetBusy, setResetBusy] = useState(false);
  const [resetMsg, setResetMsg] = useState('');
  const [resetErr, setResetErr] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    const nextErrors = {};
    if (!identifier.trim()) nextErrors.identifier = 'Enter your work email or username.';
    if (!password) nextErrors.password = 'Enter your password.';
    setFieldErrors(nextErrors);
    setError('');
    if (Object.keys(nextErrors).length > 0) return;

    setSubmitting(true);
    try {
      const loggedUser = await login({ identifier: identifier.trim(), password, rememberMe });
      toast.success('Signed in', `Welcome back, ${loggedUser.full_name}.`);
      if (loggedUser.roleSlugs?.includes('staff') || loggedUser.roleSlugs?.includes('operator')) {
        navigate('/rfid', { replace: true });
      } else {
        navigate('/dashboard', { replace: true });
      }
    } catch (err) {
      setError(err.message || 'Invalid credentials. Please verify your email and password.');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleRequestReset(e) {
    e.preventDefault();
    setResetErr('');
    setResetMsg('');
    setResetBusy(true);
    try {
      const res = await apiRequest('/api/auth/forgot-password', {
        method: 'POST',
        body: { email: resetEmail.trim() },
      });
      setResetMsg(res.message);
      if (res.devVerificationToken) setResetToken(res.devVerificationToken);
      setResetStep('confirm');
    } catch (err) {
      setResetErr(err.message);
    } finally {
      setResetBusy(false);
    }
  }

  async function handleConfirmReset(e) {
    e.preventDefault();
    setResetErr('');
    setResetBusy(true);
    try {
      const res = await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: { token: resetToken.trim(), newPassword },
      });
      setResetMsg(res.message);
      setResetStep('done');
      toast.success('Password updated', 'You may now sign in with your new password.');
    } catch (err) {
      setResetErr(err.message);
    } finally {
      setResetBusy(false);
    }
  }

  return (
      <div className="min-h-screen flex flex-col lg:flex-row bg-[#F8FAFC]">
        {/* Left Clean Enterprise Brand Panel */}
        <div className="lg:w-[46%] bg-white border-b lg:border-b-0 lg:border-r border-[#E2E8F0] p-8 sm:p-12 lg:p-16 flex flex-col justify-between">
          <div>
            <BrandLogo size={40} showSubtitle />

            <div className="mt-12 max-w-md">
              <h1 className="text-[28px] sm:text-[32px] font-bold tracking-[-0.025em] leading-[1.2] text-[#172033]">
                RFID Garment Interaction &amp; Store Analytics
              </h1>
              <p className="mt-3.5 text-[14px] text-[#64748B] leading-relaxed">
                Convert UHF RFID tag detections into structured garment interaction sessions,
                zone movement flows, fitting-room activity, and evidence-based outcome analytics.
              </p>

              <div className="mt-8 grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <TrendingUp className="w-4 h-4 text-[#2563EB] mb-2" />
                  <p className="text-[13px] font-semibold text-[#172033]">Product-Only Privacy</p>
                  <p className="text-[12px] text-[#64748B] mt-1">
                    Tracks garment EPC activity across zones with zero shopper profiling.
                  </p>
                </div>
                <div className="p-4 rounded-xl bg-[#F8FAFC] border border-[#E2E8F0]">
                  <ShieldCheck className="w-4 h-4 text-[#2563EB] mb-2" />
                  <p className="text-[13px] font-semibold text-[#172033]">Role-Scoped Security</p>
                  <p className="text-[12px] text-[#64748B] mt-1">
                    HttpOnly sessions, CSRF validation, and granular RBAC permissions.
                  </p>
                </div>
              </div>
            </div>
          </div>

          <div className="mt-12 pt-6 border-t border-[#F1F5F9] flex items-center justify-between text-[12px] text-[#94A3B8]">
            <span>Men&apos;s &amp; Women&apos;s Fashion RFID Telemetry</span>
            <span>Enterprise Platform</span>
          </div>
        </div>

        {/* Right Sign-in Card */}
        <div className="flex-1 flex items-center justify-center p-6 sm:p-10 lg:p-16">
          <div className="w-full max-w-[420px]">
            <div className="bg-white rounded-xl border border-[#E2E8F0] shadow-[0_2px_12px_rgba(15,23,42,0.04)] p-7 sm:p-8">
              <div className="mb-6">
                <h2 className="text-[22px] font-semibold tracking-[-0.01em] text-[#172033]">
                  Sign in to StyleHub
                </h2>
                <p className="text-[13px] text-[#64748B] mt-1">
                  Enter your organizational credentials to access store analytics.
                </p>
              </div>

              {error && (
                <div
                  role="alert"
                  className="mb-5 p-3.5 rounded-xl bg-red-50 border border-red-200 flex items-start gap-2.5 text-[13px] text-[#DC2626]"
                >
                  <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                  <span>{error}</span>
                </div>
              )}

              <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                <FormField label="Email or Username" htmlFor="login-identifier" required error={fieldErrors.identifier}>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-identifier"
                      type="text"
                      autoComplete="username"
                      value={identifier}
                      onChange={(e) => setIdentifier(e.target.value)}
                      placeholder="name@retailpulse.io"
                      className={`${INPUT_CLASS} h-10 pl-9 ${fieldErrors.identifier ? 'border-[#DC2626]' : ''}`}
                    />
                  </div>
                </FormField>

                <FormField label="Password" htmlFor="login-password" required error={fieldErrors.password}>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className={`${INPUT_CLASS} h-10 pl-9 pr-10 ${fieldErrors.password ? 'border-[#DC2626]' : ''}`}
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-[#94A3B8] hover:text-[#2563EB] transition-colors"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </FormField>

                <div className="flex items-center justify-between pt-1">
                  <label className="inline-flex items-center gap-2 text-[13px] text-[#64748B] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-[#E2E8F0] text-[#2563EB]"
                    />
                    Remember me
                  </label>
                  <button
                    type="button"
                    onClick={() => {
                      setResetStep('request');
                      setResetErr('');
                      setResetMsg('');
                      setForgotOpen(true);
                    }}
                    className="text-[13px] font-medium text-[#2563EB] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>

                <Button type="submit" variant="primary" size="lg" loading={submitting} className="w-full mt-2">
                  {submitting ? 'Signing in...' : 'Sign In'}
                </Button>
              </form>

              <div className="mt-6 pt-4 border-t border-[#F1F5F9] text-[11.5px] text-[#64748B]">
                Protected by session cookies, CSRF validation, and progressive account lockout. Contact your Administrator for access provisioning.
              </div>
            </div>
          </div>
        </div>

        <Modal
          open={forgotOpen}
          onClose={() => setForgotOpen(false)}
          title="Reset your password"
          subtitle="Verify your email address to issue a time-limited reset token."
        >
          {resetErr && (
            <div role="alert" className="mb-4 p-3 rounded-lg bg-red-50 border border-red-200 text-[12px] text-[#DC2626]">
              {resetErr}
            </div>
          )}
          {resetMsg && (
            <div className="mb-4 p-3 rounded-lg bg-emerald-50 border border-emerald-200 text-[12px] text-[#16A34A] flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{resetMsg}</span>
            </div>
          )}

          {resetStep === 'request' && (
            <form onSubmit={handleRequestReset} className="space-y-4">
              <FormField label="Work Email Address" htmlFor="reset-email" required>
                <input
                  id="reset-email"
                  type="email"
                  required
                  value={resetEmail}
                  onChange={(e) => setResetEmail(e.target.value)}
                  placeholder="name@retailpulse.io"
                  className={INPUT_CLASS}
                />
              </FormField>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => setForgotOpen(false)}>Cancel</Button>
                <Button type="submit" loading={resetBusy}>Send Reset Token</Button>
              </div>
            </form>
          )}

          {resetStep === 'confirm' && (
            <form onSubmit={handleConfirmReset} className="space-y-4">
              <FormField label="Verification Token" htmlFor="reset-token" required>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    id="reset-token"
                    type="text"
                    required
                    value={resetToken}
                    onChange={(e) => setResetToken(e.target.value)}
                    className={`${INPUT_CLASS} pl-9 font-mono text-[12px]`}
                  />
                </div>
              </FormField>
              <FormField
                label="New Password"
                htmlFor="reset-new-pw"
                required
                hint="Minimum 8 characters with uppercase, lowercase, and numeric characters."
              >
                <input
                  id="reset-new-pw"
                  type="password"
                  required
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  className={INPUT_CLASS}
                />
              </FormField>
              <div className="flex justify-end gap-2 pt-2">
                <Button variant="secondary" onClick={() => setForgotOpen(false)}>Cancel</Button>
                <Button type="submit" loading={resetBusy}>Update Password</Button>
              </div>
            </form>
          )}

          {resetStep === 'done' && (
            <div className="flex justify-end">
              <Button onClick={() => setForgotOpen(false)}>Return to Sign In</Button>
            </div>
          )}
        </Modal>
      </div>
  );
}
