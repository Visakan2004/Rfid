import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useAuth } from './AuthContext.jsx';

const WebSocketContext = createContext(null);

export function WebSocketProvider({ children }) {
  const { user } = useAuth();
  const [status, setStatus] = useState('disconnected'); // 'connecting' | 'connected' | 'disconnected'
  const [lastMessageAt, setLastMessageAt] = useState(null);
  const [lastEvent, setLastEvent] = useState(null);
  const wsRef = useRef(null);
  const subscribersRef = useRef(new Map());
  const retryTimerRef = useRef(null);
  const retryAttemptRef = useRef(0);

  const subscribe = useCallback((eventType, handler) => {
    if (!subscribersRef.current.has(eventType)) {
      subscribersRef.current.set(eventType, new Set());
    }
    subscribersRef.current.get(eventType).add(handler);
    return () => {
      const set = subscribersRef.current.get(eventType);
      if (set) {
        set.delete(handler);
        if (set.size === 0) subscribersRef.current.delete(eventType);
      }
    };
  }, []);

  useEffect(() => {
    if (!user) {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setStatus('disconnected');
      return undefined;
    }

    let disposed = false;

    function connect() {
      if (disposed) return;
      if (wsRef.current && (wsRef.current.readyState === WebSocket.OPEN || wsRef.current.readyState === WebSocket.CONNECTING)) {
        return;
      }

      setStatus('connecting');
      const protocol = window.location.protocol === 'https:' ? 'wss' : 'ws';
      const ws = new WebSocket(`${protocol}://${window.location.host}/ws`);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        retryAttemptRef.current = 0;
        setStatus('connected');
      };

      ws.onmessage = (msg) => {
        try {
          const parsed = JSON.parse(msg.data);
          setLastMessageAt(parsed.timestamp || new Date().toISOString());
          setLastEvent(parsed);
          const handlers = subscribersRef.current.get(parsed.type);
          if (handlers) {
            for (const fn of handlers) fn(parsed.payload, parsed);
          }
          const wildcard = subscribersRef.current.get('*');
          if (wildcard) {
            for (const fn of wildcard) fn(parsed.payload, parsed);
          }
        } catch {
          // ignore malformed ws frame
        }
      };

      ws.onerror = () => {
        if (!disposed) setStatus('disconnected');
      };

      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (disposed) return;
        setStatus('disconnected');
        const delay = Math.min(15000, 1500 * Math.pow(1.5, retryAttemptRef.current));
        retryAttemptRef.current += 1;
        retryTimerRef.current = setTimeout(connect, delay);
      };
    }

    connect();

    return () => {
      disposed = true;
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      if (wsRef.current) {
        wsRef.current.close();
        wsRef.current = null;
      }
      setStatus('disconnected');
    };
  }, [user]);

  return (
    <WebSocketContext.Provider
      value={{
        status,
        isConnected: status === 'connected',
        lastMessageAt,
        lastEvent,
        subscribe,
      }}
    >
      {children}
    </WebSocketContext.Provider>
  );
}

export function useWebSocket() {
  const ctx = useContext(WebSocketContext);
  if (!ctx) throw new Error('useWebSocket must be used inside WebSocketProvider');
  return ctx;
}
