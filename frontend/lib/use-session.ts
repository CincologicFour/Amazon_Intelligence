'use client';

import { useEffect, useState } from 'react';
import { Session } from '@supabase/supabase-js';
import { supabase } from './supabase-client';

/**
 * The one place that reads Supabase's session. `status` starts 'loading' so callers can avoid
 * flashing protected content (or the login form) before the initial check resolves — Supabase
 * keeps the session in localStorage, which isn't available during server rendering, so this can
 * only be known after mount.
 */
export function useSession(): { session: Session | null; status: 'loading' | 'ready' } {
  const [session, setSession] = useState<Session | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready'>('loading');

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setStatus('ready');
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  return { session, status };
}