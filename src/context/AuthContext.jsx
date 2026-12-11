import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { apiRequest } from '../api/client.js';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);

  const refreshMe = useCallback(async () => {
    try {
      const data = await apiRequest('/api/auth/me');
      setUser(data.user);
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    refreshMe();
  }, [refreshMe]);

  const login = async ({ identifier, password, rememberMe }) => {
    const data = await apiRequest('/api/auth/login', {
      method: 'POST',
      body: { identifier, password, rememberMe },
    });
    setUser(data.user);
    return data.user;
  };

  const logout = async () => {
    try {
      await apiRequest('/api/auth/logout', { method: 'POST' });
    } finally {
      setUser(null);
    }
  };

  const hasPermission = useCallback(
    (permCode) => {
      if (!user) return false;
      if (user.roleSlugs?.includes('super_admin') || user.roleSlugs?.includes('owner')) return true;
      return user.permissions?.includes(permCode);
    },
    [user]
  );

  const ROLE_ALIASES = {
    owner: 'super_admin',
    super_admin: 'owner',
    administrator: 'store_manager',
    store_manager: 'administrator',
    operator: 'staff',
    staff: 'operator',
  };

  const hasRole = useCallback(
    (...slugs) => {
      if (!user) return false;
      return slugs.some((s) => user.roleSlugs?.includes(s) || user.roleSlugs?.includes(ROLE_ALIASES[s]));
    },
    [user]
  );

  return (
    <AuthContext.Provider value={{ user, loading, login, logout, refreshMe, hasPermission, hasRole }}>
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
