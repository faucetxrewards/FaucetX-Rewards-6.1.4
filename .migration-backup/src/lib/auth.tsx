import { createContext, useContext, useEffect, useState, type ReactNode } from 'react';
import { supabase } from './supabase';
import { getTelegramUser, getStartParam, getInitData, initTelegram, hapticNotify } from './telegram';
import { configureAds } from './ads';
import type { Profile, PlatformSettings } from './types';
import type { Session } from '@supabase/supabase-js';

const OWNER_TELEGRAM_ID = 8307302561;

interface AuthContextValue {
  profile: Profile | null;
  session: Session | null;
  settings: PlatformSettings | null;
  loading: boolean;
  isAdmin: boolean;
  adminRole: string | null;
  isAdvertiser: boolean;
  signIn: () => Promise<void>;
  signOut: () => Promise<void>;
  refreshProfile: () => Promise<void>;
  refreshSettings: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [settings, setSettings] = useState<PlatformSettings | null>(null);
  const [loading, setLoading] = useState(true);
  const [isAdmin, setIsAdmin] = useState(false);
  const [adminRole, setAdminRole] = useState<string | null>(null);
  const [isAdvertiser, setIsAdvertiser] = useState(false);

  async function fetchProfile(userId: string) {
    const { data } = await supabase
      .from('profiles')
      .select('*')
      .eq('id', userId)
      .maybeSingle();
    setProfile(data as Profile | null);
    return data as Profile | null;
  }

  async function fetchSettings() {
    const { data } = await supabase
      .from('public_settings_view')
      .select('*')
      .maybeSingle();
    const s = data as PlatformSettings | null;
    setSettings(s);
    if (s) configureAds(s);
  }

  async function checkAdmin(userId: string) {
    const { data } = await supabase
      .from('admin_users')
      .select('role')
      .eq('user_id', userId)
      .maybeSingle();
    setAdminRole(data?.role ?? null);
    const tgUser = getTelegramUser();
    const isOwner = tgUser?.id === OWNER_TELEGRAM_ID;
    setIsAdmin(!!data || isOwner);
    if (isOwner && !data) setAdminRole('super_admin');
  }

  async function checkAdvertiser(userId: string) {
    const { data } = await supabase
      .from('advertisers')
      .select('id')
      .eq('user_id', userId)
      .maybeSingle();
    setIsAdvertiser(!!data);
  }

  async function refreshProfile() {
    if (session?.user?.id) {
      await fetchProfile(session.user.id);
    }
  }

  async function refreshSettings() {
    await fetchSettings();
  }

  async function signIn() {
    initTelegram();
    const initData = getInitData();
    const startParam = getStartParam();
    const tgUser = getTelegramUser();

    if (!initData || !tgUser) {
      setLoading(false);
      return;
    }

    try {
      const apiUrl = `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/auth-telegram`;
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
        },
        body: JSON.stringify({ initData, startParam }),
      });

      if (!response.ok) {
        const err = await response.json().catch(() => ({}));
        throw new Error(err.error || `Auth failed (${response.status})`);
      }

      const data = await response.json();
      if (!data.access_token) {
        throw new Error('No access token returned');
      }

      const { data: sessionData, error } = await supabase.auth.setSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
      });

      if (error) throw error;

      setSession(sessionData.session);
      await fetchProfile(data.user_id);
      await fetchSettings();
      await checkAdmin(data.user_id);
      await checkAdvertiser(data.user_id);
      hapticNotify('success');
    } catch (err) {
      console.error('Auth error:', err);
      hapticNotify('error');
    } finally {
      setLoading(false);
    }
  }

  async function signOut() {
    await supabase.auth.signOut();
    setProfile(null);
    setSession(null);
    setIsAdmin(false);
    setAdminRole(null);
    setIsAdvertiser(false);
  }

  useEffect(() => {
    (async () => {
      const { data: { session: existingSession } } = await supabase.auth.getSession();
      if (existingSession) {
        setSession(existingSession);
        await fetchProfile(existingSession.user.id);
        await fetchSettings();
        await checkAdmin(existingSession.user.id);
        await checkAdvertiser(existingSession.user.id);
        setLoading(false);
      } else {
        await signIn();
      }
    })();

    const { data: { subscription } } = supabase.auth.onAuthStateChange((_event, newSession) => {
      (async () => {
        setSession(newSession);
        if (newSession) {
          await fetchProfile(newSession.user.id);
          await fetchSettings();
          await checkAdmin(newSession.user.id);
          await checkAdvertiser(newSession.user.id);
        } else {
          setProfile(null);
          setIsAdmin(false);
          setAdminRole(null);
          setIsAdvertiser(false);
        }
      })();
    });

    return () => subscription.unsubscribe();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <AuthContext.Provider
      value={{ profile, session, settings, loading, isAdmin, adminRole, isAdvertiser, signIn, signOut, refreshProfile, refreshSettings }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used within AuthProvider');
  return ctx;
}
