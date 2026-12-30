/** Publish-subscribe bus carrying FIPA-style messages. Range, tower state and relays decide delay and loss. */
import { Rng } from './rng';
import type { Message, Performative, Topic } from './types';
import { PERFORMATIVES, TOPICS } from './types';
import type { World } from './world';
export interface Endpoint { id: string; x: number; z: number; alive: boolean; relay: boolean; inbox: Message[] }
export type Draft = { performative: Performative; topic: Topic; content: Record<string, any>; to?: string[]; conversationId?: string; inReplyTo?: string; replyBy?: number; protocol?: string };

export function validate(m: Partial<Message>): string | null {
  if (!m.performative || !PERFORMATIVES.includes(m.performative)) return 'unknown performative';
  if (!m.topic || !TOPICS.includes(m.topic)) return 'unknown topic';
  if (!m.sender || !m.receiver?.length) return 'missing address';
  if (m.ontology !== 'resqx-disaster-v1') return 'unknown ontology';
  if (typeof m.content !== 'object' || !m.content) return 'content is not an object';
  if (m.performative === 'propose' && !(typeof m.content.utility === 'number' && typeof m.content.etaSec === 'number' && m.content.taskId)) return 'propose needs taskId, etaSec and utility';
  if (m.performative === 'accept-proposal' && !(m.content.taskId && m.content.lease)) return 'accept-proposal needs taskId and lease';
  return null;
}
export class Bus {
  subs = new Map<Topic, Set<string>>(); eps = new Map<string, Endpoint>(); private q: { at: number; to: string; m: Message; try: number }[] = []; private n = 0; private rng: Rng; all: Message[] = [];
  constructor(private w: World, private perfect: boolean) { this.rng = new Rng(w.cfg.seed * 104729 + 5); TOPICS.forEach(t => this.subs.set(t, new Set())); }
  private link(a: Endpoint, b: Endpoint): { loss: number; delay: number; relay?: string } {
    if (this.perfect) return { loss: 0, delay: 1 };
    const bad = !this.w.tower.up || this.w.jam;
    if (!bad) return { loss: 0, delay: 2 + (this.rng.chance(0.2) ? 1 : 0) };
    if (Math.hypot(a.x - b.x, a.z - b.z) < 230) return { loss: 0.01, delay: 2 };
    for (const r of this.eps.values()) if (r.relay && r.alive && r.id !== a.id && r.id !== b.id && Math.hypot(r.x - a.x, r.z - a.z) < 480 && Math.hypot(r.x - b.x, r.z - b.z) < 480) return { loss: 0.05, delay: 5, relay: r.id };
    return { loss: this.w.jam ? 0.45 : 0.24, delay: 9 + Math.floor(this.rng.next() * 18) };
  }
  send(from: string, d: Draft): Message {
    const to = (d.to ?? [...this.subs.get(d.topic)!]).filter(x => x !== from);
    const m: Message = {
      id: `msg-${String(++this.n).padStart(5, '0')}`, tick: this.w.tick, performative: d.performative, sender: from, receiver: to, topic: d.topic, protocol: d.protocol ?? (['cfp', 'propose', 'refuse', 'accept-proposal', 'reject-proposal'].includes(d.performative) ? 'fipa-contract-net' : d.performative === 'request' || d.performative === 'agree' ? 'fipa-request' : 'resqx-pubsub'),
      conversationId: d.conversationId ?? `conv-${this.n}`, inReplyTo: d.inReplyTo, replyBy: d.replyBy, ontology: 'resqx-disaster-v1', content: d.content,
      delivery: { status: to.length ? 'pending' : 'delivered', delayTicks: 0, attempts: 1, lostTo: [] },
    };
    this.all.push(m);
    this.w.emit('message', { id: m.id, performative: m.performative, topic: m.topic, to: to.length }, from);
    const s = this.eps.get(from)!;
    for (const r of to) this.queue(s, r, m, 1);
    return m;
  }
  private queue(s: Endpoint, r: string, m: Message, attempt: number) {
    const e = this.eps.get(r); if (!e) return; const l = this.link(s, e); if (l.relay) m.delivery.relay = l.relay;
    if (this.rng.chance(l.loss)) {
      // Broadcast heartbeats are not retried; everything directed gets three attempts.
      if (m.topic === 'heartbeat' || attempt >= 3) { m.delivery.lostTo.push(r); this.settle(m); this.w.emit('message_lost', { id: m.id, to: r, attempts: attempt }, m.sender); if (attempt >= 3) this.w.emit('guardrail', { rule: 'message retry limit', detail: m.id }, m.sender); return; }
      m.delivery.attempts = Math.max(m.delivery.attempts, attempt + 1); this.q.push({ at: this.w.tick + 8, to: r, m, try: attempt + 1 }); return;
    }
    m.delivery.delayTicks = Math.max(m.delivery.delayTicks, this.w.tick + l.delay - m.tick);
    this.q.push({ at: this.w.tick + l.delay, to: r, m, try: 0 });
  }
  private left = new Map<string, number>();
  private settle(m: Message) { const n = (this.left.get(m.id) ?? m.receiver.length) - 1; this.left.set(m.id, n); if (n <= 0) { m.delivery.status = !m.delivery.lostTo.length ? 'delivered' : m.delivery.lostTo.length >= m.receiver.length ? 'lost' : 'partial'; this.left.delete(m.id); } }
  pump() {
    if (!this.q.length) return; const due = this.q.filter(x => x.at <= this.w.tick); if (!due.length) return; this.q = this.q.filter(x => x.at > this.w.tick);
    for (const x of due) {
      if (x.try) { this.queue(this.eps.get(x.m.sender)!, x.to, x.m, x.try); continue; }
      this.settle(x.m); const e = this.eps.get(x.to)!; if (!e.alive) continue;
      // Interference sometimes garbles a directed message. The receiver's schema check has to catch it.
      const noisy = !this.perfect && (this.w.jam || !this.w.tower.up) && x.m.topic !== 'heartbeat' && x.m.receiver.length === 1 && this.rng.chance(0.05);
      e.inbox.push(noisy ? { ...x.m, ontology: 'garbled' } : x.m);
      if (x.m.topic !== 'heartbeat') this.w.emit('message_delivered', { id: x.m.id }, x.to);
    }
  }
}
