import { useState } from 'react';
import { LogIn, UserPlus } from 'lucide-react';
import { supabase } from '../lib/api';
import { toast } from '../lib/store';
import { Field } from './ui';

export function AuthPanel() {
  const [email, setEmail] = useState('');
  const [pw, setPw] = useState('');
  const [busy, setBusy] = useState(false);
  if (!supabase) return <p className="text-sm text-ink/60">Cloud sign-in is not configured in this build. Bluetooth control works offline.</p>;
  const go = async (signup: boolean) => {
    setBusy(true);
    try {
      const r = signup
        ? await supabase!.auth.signUp({ email, password: pw, options: { emailRedirectTo: location.origin } })
        : await supabase!.auth.signInWithPassword({ email, password: pw });
      if (r.error) throw r.error;
      if (signup && !r.data.session) toast('Check your email to verify the account, then sign in.', 'info');
      else toast('Signed in', 'ok');
    } catch (e) { toast((e as Error).message, 'error'); } finally { setBusy(false); }
  };
  return (
    <form className="grid gap-3 sm:grid-cols-[1fr_1fr_auto_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); void go(false); }}>
      <Field label="Email"><input className="field" type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} /></Field>
      <Field label="Password"><input className="field" type="password" autoComplete="current-password" minLength={8} required value={pw} onChange={(e) => setPw(e.target.value)} /></Field>
      <button type="submit" disabled={busy} className="btn bg-ink text-white hover:bg-ink-2 dark:bg-sky-600"><LogIn size={16} /> Sign in</button>
      <button type="button" disabled={busy || pw.length < 8 || !email} onClick={() => void go(true)} className="btn-ghost"><UserPlus size={16} /> Create account</button>
      <p className="text-[11px] text-ink/50 sm:col-span-4">New accounts have no device access until an administrator grants a role (viewer, operator or engineer).</p>
    </form>
  );
}
