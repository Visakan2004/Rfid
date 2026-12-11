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
                wrap: 'bg-[#ECFDF5] border-[#A7F3D0] text-[#172B4D]',
                iconBg: 'bg-[#15966A] text-white',
                Icon: CheckCircle2,
              },
              error: {
                wrap: 'bg-[#FEF2F2] border-[#FECACA] text-[#172B4D]',
                iconBg: 'bg-[#DC4C4C] text-white',
                Icon: AlertCircle,
              },
              warning: {
                wrap: 'bg-[#FFFBEB] border-[#FDE68A] text-[#172B4D]',
                iconBg: 'bg-[#D99020] text-white',
                Icon: AlertTriangle,
              },
              info: {
                wrap: 'bg-[#EAF1FF] border-[#C7DAFC] text-[#172B4D]',
                iconBg: 'bg-[#2864DC] text-white',
                Icon: Info,
              },
            }[t.type] || {
              wrap: 'bg-white border-[#E5EAF1] text-[#172B4D]',
              iconBg: 'bg-[#2864DC] text-white',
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
                transition={{ duration: 0.16, ease: 'easeOut' }}
                className={`pointer-events-auto rounded-xl border shadow-md px-3.5 py-3 flex items-start gap-3 ${styles.wrap}`}
              >
                <div className={`w-6 h-6 rounded-full flex items-center justify-center shrink-0 mt-0.5 ${styles.iconBg}`}>
                  <Icon className="w-3.5 h-3.5" />
                </div>
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-[#172033] leading-snug">{t.title}</p>
                  {t.message && <p className="text-[12px] text-[#475569] mt-0.5 leading-snug">{t.message}</p>}
                </div>
                <button
                  type="button"
                  onClick={() => removeToast(t.id)}
                  className="p-1 rounded-md text-[#64748B] hover:text-[#172033] hover:bg-black/5 transition-colors cursor-pointer"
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
