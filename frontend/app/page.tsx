'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useSession } from '../lib/use-session';

/** The bare site URL. Sends a logged-in person straight to their dashboard, everyone else to login. */
export default function RootPage() {
  const router = useRouter();
  const { session, status } = useSession();

  useEffect(() => {
    if (status === 'ready') router.replace(session ? '/dashboard' : '/login');
  }, [status, session, router]);

  return null;
}