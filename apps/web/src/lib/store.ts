import { create } from 'zustand';
import type { CalMsg, ChannelId, ChMsg, DevMsg, LinkState, LogMsg, TransportKind } from '@milkify/connectivity';
import type { Me } from './api';

export interface TermLine { id: number; at: number; dir: 'tx' | 'rx' | 'sys'; lvl: 'info' | 'warn' | 'error'; text: string }
export interface Toast { id: number; lvl: 'info' | 'warn' | 'error' | 'ok'; text: string }
export interface LocalOp {
  command_id: string; op: string; channel: string | null; mode: string | null; target: number | null; ack_code: string | null;
  state: string | null; why: string | null; elapsed_ms: number | null; estimate: number | null; estimate_unit: string | null;
  measured: number | null; transport: TransportKind; device: string; at: number; uploaded?: boolean;
}

interface S {
  transport: TransportKind | null;
  link: LinkState;
  linkDetail: string;
  deviceId: string | null;
  deviceOnline: boolean | null;
  dev: DevMsg | null; devAt: number;
  ch: Record<ChannelId, ChMsg | null>; chAt: Record<ChannelId, number>;
  cal: CalMsg | null; calAt: number;
  events: LogMsg[];
  term: TermLine[];
  toasts: Toast[];
  ops: LocalOp[];
  me: Me | null;
  engineering: boolean;
  theme: 'light' | 'dark';
}

let seq = 1;
const OPS_KEY = 'milkify.ops.v1';
const loadOps = (): LocalOp[] => { try { return JSON.parse(localStorage.getItem(OPS_KEY) ?? '[]') as LocalOp[]; } catch { return []; } };

export const useStore = create<S>(() => ({
  transport: null,
  link: 'disconnected',
  linkDetail: '',
  deviceId: null,
  deviceOnline: null,
  dev: null, devAt: 0,
  ch: { water1: null, water2: null, powder: null }, chAt: { water1: 0, water2: 0, powder: 0 },
  cal: null, calAt: 0,
  events: [],
  term: [],
  toasts: [],
  ops: typeof localStorage !== 'undefined' ? loadOps() : [],
  me: null,
  engineering: false,
  theme: (typeof localStorage !== 'undefined' && localStorage.getItem('milkify.theme') === 'dark') ? 'dark' : 'light',
}));

export const set = useStore.setState;
export const get = useStore.getState;

export function term(dir: TermLine['dir'], text: string, lvl: TermLine['lvl'] = 'info') {
  set((s) => ({ term: [...s.term.slice(-599), { id: seq++, at: Date.now(), dir, lvl, text }] }));
}

export function toast(text: string, lvl: Toast['lvl'] = 'info') {
  const id = seq++;
  set((s) => ({ toasts: [...s.toasts.slice(-3), { id, lvl, text }] }));
  setTimeout(() => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })), lvl === 'error' ? 8000 : 4500);
}

export function upsertOp(op: Partial<LocalOp> & { command_id: string }) {
  set((s) => {
    const i = s.ops.findIndex((o) => o.command_id === op.command_id);
    const ops = [...s.ops];
    if (i >= 0) ops[i] = { ...ops[i]!, ...op, uploaded: op.uploaded ?? false };
    else ops.unshift({ op: '', channel: null, mode: null, target: null, ack_code: null, state: null, why: null, elapsed_ms: null, estimate: null, estimate_unit: null, measured: null, transport: 'ble', device: '', at: Date.now(), ...op });
    const trimmed = ops.slice(0, 200);
    try { localStorage.setItem(OPS_KEY, JSON.stringify(trimmed)); } catch { /* quota */ }
    return { ops: trimmed };
  });
}

export function resetDeviceState() {
  set({ dev: null, devAt: 0, ch: { water1: null, water2: null, powder: null }, chAt: { water1: 0, water2: 0, powder: 0 }, cal: null, calAt: 0, deviceOnline: null });
}

/** Data freshness for explicit stale/unavailable labelling. */
export type Freshness = 'live' | 'stale' | 'offline' | 'none';
export function freshness(at: number, now: number, staleMs = 15000, offlineMs = 35000): Freshness {
  if (!at) return 'none';
  const age = now - at;
  if (age > offlineMs) return 'offline';
  if (age > staleMs) return 'stale';
  return 'live';
}
