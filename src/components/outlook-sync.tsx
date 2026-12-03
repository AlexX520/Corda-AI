'use client';
import { Check, Minus } from 'lucide-react';
import { Button } from './ui/button';

export type SyncItem = { id: string; subject: string; from: string; result: 'imported' | 'skipped'; categories: string[] };
export type SyncState = { mailbox: string; total: number | null; items: SyncItem[]; finished: boolean; error: string | null };

const KIND: [RegExp, string][] = [
  [/escalation|complaint/i, 'Escalation'],
  [/reschedul/i, 'Reschedule'],
  [/cancel/i, 'Cancel'],
  [/availability/i, 'Availability'],
  [/preference/i, 'Preferences'],
  [/new meeting|request/i, 'New request'],
  [/confirm/i, 'Confirmation'],
];
const kindOf = (c: string) => KIND.find(([re]) => re.test(c))?.[1] || c;

/** Reading a linked Outlook inbox: a batch at a time, so the desk sees each email land. */
export function OutlookSyncPanel({ state, onClose, onOpenInbox }: { state: SyncState; onClose: () => void; onOpenInbox: () => void }) {
  const done = state.items.length;
  const total = state.total ?? 0;
  const pct = state.finished ? 100 : total ? Math.round((done / total) * 100) : 4;
  const review = state.items.filter((i) => i.result === 'imported').length;
  return (
    <div className="ol-sync-backdrop" role="dialog" aria-label="Reading Outlook inbox">
      <div className="ol-sync">
        <div className="ol-sync-head">
          <span className="ol-sync-mark" aria-hidden>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M12 2l2.2 7.8L22 12l-7.8 2.2L12 22l-2.2-7.8L2 12l7.8-2.2z" /></svg>
          </span>
          <div>
            <strong>{state.finished ? 'Inbox read' : 'Reading your Outlook inbox'}</strong>
            <span>{state.mailbox}</span>
          </div>
        </div>
        <div className="ol-sync-bar" aria-hidden><span style={{ width: `${pct}%` }} /></div>
        <div className="ol-sync-count">
          {state.error
            ? <span className="warn">{state.error}</span>
            : state.finished
              ? <span>{done} email{done === 1 ? '' : 's'} read · {review} to review</span>
              : <span>{total ? `${done} of ${total} emails` : 'Looking for new mail…'}</span>}
          {!state.finished && !state.error && <span className="ol-sync-live">Corda is reading</span>}
        </div>
        <ul className="ol-sync-list">
          {[...state.items].reverse().map((i) => (
            <li key={i.id} className={i.result}>
              <span className="ic">{i.result === 'imported' ? <Check size={12} /> : <Minus size={12} />}</span>
              <span className="sub">{i.subject}</span>
              <span className="tags">
                {i.result === 'imported'
                  ? [...new Set(i.categories.map(kindOf))].slice(0, 2).map((k) => <em key={k}>{k}</em>)
                  : <small>Not about a conference</small>}
              </span>
            </li>
          ))}
        </ul>
        {(state.finished || state.error) && (
          <div className="ol-sync-actions">
            <Button variant="outline" onClick={onClose}>Close</Button>
            <Button onClick={onOpenInbox}>Open Inbox</Button>
          </div>
        )}
      </div>
    </div>
  );
}
