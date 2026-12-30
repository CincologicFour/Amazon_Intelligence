'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '../../../lib/supabase-client';
import { useSession } from '../../../lib/use-session';
import { getUsageSummary } from '../../../lib/api-client';

const MIN_PASSWORD_LENGTH = 8;
const inputCls = 'w-full rounded-md border border-neutral-300 px-3 py-2 text-sm';

type Message = { kind: 'ok' | 'error'; text: string } | null;

function Feedback({ message }: { message: Message }) {
  if (!message) return null;
  return <div className={`text-sm ${message.kind === 'ok' ? 'text-green-700' : 'text-red-600'}`}>{message.text}</div>;
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="rounded-lg border border-neutral-200 bg-white p-4">
      <h2 className="text-sm font-semibold text-neutral-800 mb-3">{title}</h2>
      {children}
    </section>
  );
}

/**
 * Asks Supabase to sign in with the typed password. Used as a "type your current password" check
 * before changing the email or password, so someone at an unlocked, signed-in computer can't change
 * them without knowing it.
 */
async function currentPasswordIsCorrect(email: string, password: string): Promise<boolean> {
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  return !error;
}

export default function SettingsPage() {
  const router = useRouter();
  const { session, status } = useSession();
  const email = session?.user.email ?? '';
  const pendingEmail = session?.user.new_email ?? null;

  const [plan, setPlan] = useState<string | null>(null);

  const [newEmail, setNewEmail] = useState('');
  const [emailPassword, setEmailPassword] = useState('');
  const [emailBusy, setEmailBusy] = useState(false);
  const [emailMsg, setEmailMsg] = useState<Message>(null);

  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [passwordBusy, setPasswordBusy] = useState(false);
  const [passwordMsg, setPasswordMsg] = useState<Message>(null);

  useEffect(() => {
    getUsageSummary()
      .then((u) => setPlan(u.plan))
      .catch(() => setPlan(null));
  }, []);

  if (status === 'loading' || !session) return <div className="text-sm text-neutral-500">Loading…</div>;

  async function handleEmailChange(e: React.FormEvent) {
    e.preventDefault();
    setEmailMsg(null);
    const target = newEmail.trim();
    if (target.toLowerCase() === email.toLowerCase()) {
      setEmailMsg({ kind: 'error', text: "That's already your email address." });
      return;
    }
    setEmailBusy(true);
    try {
      if (!(await currentPasswordIsCorrect(email, emailPassword))) {
        setEmailMsg({ kind: 'error', text: 'Your current password is wrong.' });
        return;
      }
      const { error } = await supabase.auth.updateUser({ email: target });
      if (error) throw error;
      setEmailMsg({
        kind: 'ok',
        text: `We've sent a confirmation link to ${target}. Your email only changes once you click it (you may also get one at your current address — confirm both if so).`,
      });
      setNewEmail('');
      setEmailPassword('');
    } catch (err) {
      setEmailMsg({ kind: 'error', text: (err as Error).message });
    } finally {
      setEmailBusy(false);
    }
  }

  async function handlePasswordChange(e: React.FormEvent) {
    e.preventDefault();
    setPasswordMsg(null);
    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setPasswordMsg({ kind: 'error', text: `Use at least ${MIN_PASSWORD_LENGTH} characters.` });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPasswordMsg({ kind: 'error', text: "The two new passwords don't match." });
      return;
    }
    if (newPassword === currentPassword) {
      setPasswordMsg({ kind: 'error', text: 'Choose a password different from your current one.' });
      return;
    }
    setPasswordBusy(true);
    try {
      if (!(await currentPasswordIsCorrect(email, currentPassword))) {
        setPasswordMsg({ kind: 'error', text: 'Your current password is wrong.' });
        return;
      }
      const { error } = await supabase.auth.updateUser({ password: newPassword });
      if (error) throw error;
      setPasswordMsg({ kind: 'ok', text: 'Password changed.' });
      setCurrentPassword('');
      setNewPassword('');
      setConfirmPassword('');
    } catch (err) {
      setPasswordMsg({ kind: 'error', text: (err as Error).message });
    } finally {
      setPasswordBusy(false);
    }
  }

  async function handleSignOut() {
    await supabase.auth.signOut();
    router.replace('/login');
  }

  return (
    <div className="max-w-xl space-y-4">
      <h1 className="text-xl font-semibold">Settings</h1>

      <Card title="Account">
        <dl className="text-sm space-y-1">
          <div className="flex justify-between"><dt className="text-neutral-500">Email</dt><dd>{email}</dd></div>
          {pendingEmail && (
            <div className="flex justify-between"><dt className="text-neutral-500">Waiting to confirm</dt><dd className="text-amber-700">{pendingEmail}</dd></div>
          )}
          <div className="flex justify-between">
            <dt className="text-neutral-500">Plan</dt>
            <dd>{plan ?? '—'} <Link href="/account/usage" className="ml-2 text-blue-600 hover:underline">See usage</Link></dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-neutral-500">Member since</dt>
            <dd>{new Date(session.user.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })}</dd>
          </div>
        </dl>
        <button onClick={handleSignOut} className="mt-4 text-sm underline text-neutral-500">Sign out</button>
      </Card>

      <Card title="Change email">
        <form onSubmit={handleEmailChange} className="flex flex-col gap-3">
          <input type="email" required placeholder="New email address" value={newEmail} onChange={(e) => setNewEmail(e.target.value)} className={inputCls} />
          <input type="password" required placeholder="Current password" autoComplete="current-password" value={emailPassword} onChange={(e) => setEmailPassword(e.target.value)} className={inputCls} />
          <Feedback message={emailMsg} />
          <button type="submit" disabled={emailBusy} className="self-start rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
            {emailBusy ? 'Please wait…' : 'Change email'}
          </button>
        </form>
      </Card>

      <Card title="Change password">
        <form onSubmit={handlePasswordChange} className="flex flex-col gap-3">
          <input type="password" required placeholder="Current password" autoComplete="current-password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className={inputCls} />
          <input type="password" required minLength={MIN_PASSWORD_LENGTH} placeholder={`New password (at least ${MIN_PASSWORD_LENGTH} characters)`} autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className={inputCls} />
          <input type="password" required placeholder="Repeat new password" autoComplete="new-password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} className={inputCls} />
          <Feedback message={passwordMsg} />
          <button type="submit" disabled={passwordBusy} className="self-start rounded-md bg-neutral-900 text-white px-4 py-2 text-sm disabled:opacity-50">
            {passwordBusy ? 'Please wait…' : 'Change password'}
          </button>
        </form>
      </Card>
    </div>
  );
}
