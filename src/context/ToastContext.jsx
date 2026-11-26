import React, { createContext, useCallback, useContext, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { AlertCircle, AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

const ToastContext = createContext(null);

export function ToastProvider({ children }) {
  const [toasts, setToasts] = useState([]);

  const removeToast = useCallback((id) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback(
    ({ type = 'info', title, message, duration = 4500 }) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-4), { id, type, title, message }]);
      if (duration > 0) {
        setTimeout(() => removeToast(id), duration);
      }
      return id;
    },
    [removeToast]
  );

  const toast = {
    success: (title, message) => addToast({ type: 'success', title, message }),
    error: (title, message) => addToast({ type: 'error', title, message, duration: 6000 }),
    warning: (title, message) => addToast({ type: 'warning', title, message }),
    info: (title, message) => addToast({ type: 'info', title, message }),
  };

  return (
    <ToastContext.Provider value={toast}>
      {children}
      <div
        aria-live="polite"
        aria-label="Notifications"
        className="fixed bottom-4 right-4 z-[70] flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
      >
        <AnimatePresence initial={false}>
          {toasts.map((t) => {
            const styles = {
              success: {
                wrap: 'bg-white border-[#16A34A]/25 text-[#172033]',
                iconBg: 'bg-emerald-50 text-[#16A34A]',
                Icon: CheckCircle2,
              },
              error: {
                wrap: 'bg-white border-[#DC2626]/25 text-[#172033]',
                iconBg: 'bg-red-50 text-[#DC2626]',
                Icon: AlertCircle,
              },
              warning: {
                wrap: 'bg-white border-[#D97706]/25 text-[#172033]',
                iconBg: 'bg-amber-50 text-[#D97706]',
                Icon: AlertTriangle,
              },
              info: {
                wrap: 'bg-white border-[#2563EB]/25 text-[#172033]',
                iconBg: 'bg-[#EFF6FF] text-[#2563EB]',
                Icon: Info,
              },
            }[t.type] || {
              wrap: 'bg-white border-[#E2E8F0]',
              iconBg: 'bg-[#EFF6FF] text-[#2563EB]',
              Icon: Info,
            };

            const Icon = styles.Icon;

            return (
              <motion.div
                key={t.id}
                role="status"
                initial={{ opacity: 0, y: 12, scale: 0.97 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: 8, scale: 0.97 }}
                transition={{ duration: 0.18, ease: 'easeOut' }}
                className={`pointer-events-auto rounded-xl border shadow-lg p-3.5 flex items-start gap-3 ${styles.wrap}`}
              >
                <div className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 ${styles.iconBg}`}>
                  <Icon className="w-4 h-4" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-[#172033] leading-snug">{t.title}</p>
                  {t.message && <p className="text-[12px] text-[#64748B] mt-0.5 leading-snug">{t.message}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => removeToast(t.id)}
                  className="p-1 rounded-md text-[#94A3B8] hover:text-[#172033] hover:bg-[#F8FAFC] transition-colors"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used within ToastProvider');
  return ctx;
}
