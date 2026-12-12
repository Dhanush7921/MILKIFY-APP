import { useEffect, useRef, useState } from 'react';
import { Eraser, Download } from 'lucide-react';
import { useStore } from '../lib/store';
import { send } from '../lib/device';
import { SectionTitle } from './ui';

export function TerminalPanel() {
  const { term, link } = useStore();
  const [filter, setFilter] = useState<'all' | 'tx' | 'rx' | 'sys'>('all');
  const [follow, setFollow] = useState(true);
  const box = useRef<HTMLDivElement>(null);
  const lines = term.filter((l) => filter === 'all' || l.dir === filter);
  useEffect(() => { if (follow && box.current) box.current.scrollTop = box.current.scrollHeight; }, [lines.length, follow]);
  const exportLog = () => {
    const blob = new Blob([term.map((l) => `${new Date(l.at).toISOString()} ${l.dir.toUpperCase()} ${l.lvl.toUpperCase()} ${l.text}`).join('\n')], { type: 'text/plain' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `milkify-log-${Date.now()}.txt`; a.click(); URL.revokeObjectURL(a.href);
  };
  const color = { tx: 'text-sky-300', rx: 'text-mint-300', sys: 'text-slate-400' };
  return (
    <section className="card p-5 sm:p-6">
      <SectionTitle kicker="Diagnostics" title="Terminal" right={
        <div className="flex flex-wrap gap-2">
          <select className="field py-2 text-sm" value={filter} onChange={(e) => setFilter(e.target.value as typeof filter)}><option value="all">All</option><option value="tx">Sent</option><option value="rx">Received</option><option value="sys">System</option></select>
          <button className="btn-ghost" disabled={link !== 'connected'} onClick={() => void send({ op: 'get_log' })}>Fetch device log</button>
          <button className="btn-ghost" disabled={link !== 'connected'} onClick={() => void send({ op: 'get_state' })}>Get state</button>
          <button className="btn-ghost" onClick={exportLog} disabled={term.length === 0}><Download size={15} /> Export</button>
          <button className="btn-ghost" onClick={() => useStore.setState({ term: [] })}><Eraser size={15} /> Clear</button>
        </div>} />
      <div ref={box} onScroll={(e) => { const el = e.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 40); }}
        className="h-[60vh] overflow-y-auto rounded-2xl bg-[#0b1726] p-4 font-mono text-[12px] leading-relaxed text-slate-200 shadow-inner" role="log" aria-live="polite">
        {lines.length === 0 && <div className="text-slate-500">No traffic yet. Commands, acknowledgements and device events appear here. Passwords and secrets are masked.</div>}
        {lines.map((l) => (
          <div key={l.id} className={l.lvl === 'error' ? 'text-red-300' : l.lvl === 'warn' ? 'text-amber-200' : ''}>
            <span className="text-slate-500">{new Date(l.at).toLocaleTimeString()}</span>{' '}
            <span className={`${color[l.dir]} font-semibold`}>{l.dir === 'tx' ? '→' : l.dir === 'rx' ? '←' : '•'} {l.dir.toUpperCase()}</span>{' '}
            <span className="break-all">{l.text}</span>
          </div>
        ))}
      </div>
    </section>
  );
}
