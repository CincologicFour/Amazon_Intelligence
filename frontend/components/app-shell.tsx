'use client';

import { usePathname, useRouter } from 'next/navigation';
import { useEffect, type ReactNode } from 'react';
import { Sidebar } from './sidebar';
import { useSession } from '../lib/use-session';

/**
 * Wraps every page. On /login, renders the form alone (no sidebar, no guard — that would
 * redirect-loop a logged-out person trying to reach the login page). Everywhere else, waits for
 * the session check, sends a logged-out person to /login, and only then renders the page — so a
 * protected page never flashes its content before the redirect happens.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const { session, status } = useSession();
  const isLoginPage = pathname === '/login';

  useEffect(() => {
    if (!isLoginPage && status === 'ready' && !session) {
      router.replace('/login');
    }
  }, [isLoginPage, status, session, router]);

  if (isLoginPage) return <main className="flex-1 min-h-screen p-6">{children}</main>;

  if (status === 'loading' || !session) {
    // Either still checking, or logged-out and about to be redirected — show nothing worth reading.
    return <div className="flex-1 min-h-screen" />;
  }

  return (
    <>
      <Sidebar />
      <main className="flex-1 min-h-screen p-6">{children}</main>
    </>
  );
}