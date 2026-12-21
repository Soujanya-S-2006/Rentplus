import { createContext, useContext, useEffect, useState } from 'react';
import { getStoredUser, onAuthChange } from './api.js';

const AuthContext = createContext({ user: null });

export function AuthProvider({ children }) {
  const [user, setUser] = useState(getStoredUser());
  useEffect(() => onAuthChange(setUser), []);
  return <AuthContext.Provider value={{ user }}>{children}</AuthContext.Provider>;
}

export const useAuth = () => useContext(AuthContext);
