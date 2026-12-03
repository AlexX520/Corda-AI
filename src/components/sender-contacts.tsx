'use client';
import { SelectMenu } from './ui/select-menu';
import { useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { AppState } from '@/lib/types';
import { Button } from './ui/button';
import type { Run } from './shared';

/**
 * Extra sender addresses per company, e.g. a test mailbox (Tao and Alex test from school or
 * personal addresses, which would otherwise show as unregistered senders).
 */
export function SenderContacts({ data, run }: { data: AppState; run: Run }) {
  const companies = [
    ...data.issuers.map((i) => ({ kind: 'issuer' as const, id: i.id, name: i.name, list: (i as { extraContacts?: string[] }).extraContacts || [] })),
    ...data.investors.map((i) => ({ kind: 'investor' as const, id: i.id, name: i.name, list: (i as { extraContacts?: string[] }).extraContacts || [] })),
  ].sort((a, b) => (a.kind === b.kind ? 0 : a.kind === 'issuer' ? -1 : 1) || a.name.localeCompare(b.name));
  const [email, setEmail] = useState('');
  const [pick, setPick] = useState('');
  const [busy, setBusy] = useState(false);
  const listed = companies.flatMap((c) => c.list.map((e) => ({ ...c, email: e })));
  const valid = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
  const save = async (kind: string, id: string, address: string, remove = false) => {
    setBusy(true);
    const ok = await run('senderContact', { kind, id, email: address, remove }, remove ? 'Address removed.' : `Emails from ${address} now count as that company.`);
    setBusy(false);
    if (ok && !remove) {
      setEmail('');
      setPick('');
    }
  };
  return (
    <section className="panel settings-panel v5-senders">
      <h3>Extra sender addresses</h3>
      <p className="muted">
        Emails from these exact addresses count as the company, e.g. a test mailbox or an assistant’s personal address. Other unregistered senders stay flagged.
      </p>
      {listed.length > 0 ? (
        <ul className="list">
          {listed.map((x) => (
            <li key={`${x.kind}:${x.id}:${x.email}`}>
              <span className="addr">{x.email}</span>
              <ArrowRight size={14} aria-hidden="true" className="arrow" />
              <span className="co">
                {x.name}
                <em>{x.kind === 'issuer' ? 'Issuer' : 'Investor'}</em>
              </span>
              <button className="rm" aria-label={`Remove ${x.email}`} disabled={busy} onClick={() => save(x.kind, x.id, x.email, true)}>
                <X size={14} />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="no-addr">No extra addresses yet.</p>
      )}
      <div className="add">
        <input aria-label="Sender address" type="email" placeholder="name@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <SelectMenu
          ariaLabel="Company"
          placeholder="Choose company"
          value={pick}
          onChange={setPick}
          className="co-pick"
          options={companies.map((c) => ({ value: `${c.kind}:${c.id}`, label: c.name, group: c.kind === 'issuer' ? 'Issuers' : 'Investors' }))}
        />
        <Button disabled={busy || !valid || !pick} onClick={() => save(pick.split(':')[0], pick.split(':')[1], email.trim())}>
          Add
        </Button>
      </div>
    </section>
  );
}
