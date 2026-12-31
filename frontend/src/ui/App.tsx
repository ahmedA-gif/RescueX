import { Component, Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react';
import { Engine } from '../render/engine';
import { checkApi, live, useStore, type Tab } from './store';
import { Command } from './Command';
import { Wipe } from './Wipe';
import { sound } from './sound';
import { STORIES, storyOf } from './stories';

// Opened on demand, so the city starts without waiting for charts and tables.
const Comms = lazy(() => import('./Comms').then(m => ({ default: m.Comms }))), Agents = lazy(() => import('./Agents').then(m => ({ default: m.Agents }))), Analysis = lazy(() => import('./Analysis').then(m => ({ default: m.Analysis }))), Advisor = lazy(() => import('./Advisor').then(m => ({ default: m.Advisor }))), RenderLab = lazy(() => import('./RenderLab').then(m => ({ default: m.RenderLab })));
const TABS: [Tab, string][] = [['command', 'City'], ['comms', 'Messages'], ['agents', 'Agents'], ['analysis', 'Results'], ['advisor', 'Advisor'], ['render', 'Graphics']];
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
/** The way in: five stories. Pointing at one flies the camera to the place where it will happen. */
function Menu({ pick }: { pick: (k: string) => void }) {
  const [on, setOn] = useState('inferno'), st = storyOf(on); useEffect(() => { const E = live.engine; E?.menu(on); E?.setMood(st.mood); }, [on]);
  return <div className="menu"><h1>RESQ-X</h1><p className="who">Ten rescue agents. No script. They talk, bid and decide for themselves.</p>
    <ul onKeyDown={e => { if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return; const b = [...e.currentTarget.querySelectorAll('button')], i = b.indexOf(document.activeElement as HTMLButtonElement); b[(i + (e.key === 'ArrowDown' ? 1 : b.length - 1)) % b.length]?.focus(); e.preventDefault(); }}>{STORIES.map(q => <li key={q.key} data-on={q.key === on}><button onPointerEnter={() => setOn(q.key)} onFocus={() => setOn(q.key)} onClick={() => pick(q.key)}>{q.title}</button></li>)}</ul>
    <div className="brief" key={on}><p>{st.line}</p><button className="btn go" onClick={() => pick(on)}>{on === 'sandbox' ? 'Enter the city' : 'Start'}</button></div></div>;
}
class Guard extends Component<{ children: ReactNode }, { e: string }> { state = { e: '' }; static getDerivedStateFromError(e: Error) { return { e: e.message }; } render() { return this.state.e ? <div className="page"><div className="wrap"><h2>This view stopped</h2><p className="lead">{this.state.e}</p><button className="btn go" style={{ marginTop: 16 }} onClick={() => location.reload()}>Reload</button></div></div> : this.props.children; } }
export function App() {
  const stage = useRef<HTMLDivElement>(null), s = useStore(), [ready, setReady] = useState(false), [fail, setFail] = useState(''), [wipe, setWipe] = useState<{ mode: 'flood' | 'crack' | 'burn' | 'dark'; story?: string } | null>(null), [stats, setStats] = useState<any>(null); const breached = useRef(false);
  useEffect(() => { const h = location.hash.slice(1) as Tab; if ([...TABS.map(t => t[0]), 'opening'].includes(h)) s.set({ tab: h }); checkApi(); const t = setTimeout(() => { try { const E = new Engine(stage.current!); live.engine = E; E.calm = calm; E.onStats = setStats; E.pace = useStore.getState().speed; E.onSlow = on => live.worker?.postMessage({ type: 'speed', v: on ? 0.45 : useStore.getState().speed }); (window as any).__resqx = { E, live, store: useStore }; setReady(true); if (h && h !== ('opening' as Tab)) { useStore.getState().begin('sandbox'); useStore.getState().go(h); } else useStore.getState().init(); } catch (e: any) { setFail(e?.message ?? 'WebGL could not start'); } }, 60); return () => clearTimeout(t); }, []);
  useEffect(() => { if (live.engine) live.engine.busy = s.playing; }, [s.playing, ready]);
  // A hidden tab should cost nothing: the city waits until somebody looks again.
  useEffect(() => { let was = false; const f = () => { const S = useStore.getState(); if (document.hidden) { was = S.playing; if (was) S.play(false); } else if (was) { was = false; S.play(true); } }; document.addEventListener('visibilitychange', f); return () => document.removeEventListener('visibilitychange', f); }, []);
  const scene3d = s.tab === 'opening' || s.tab === 'command' || s.tab === 'render'; useEffect(() => { if (live.engine) live.engine.paused = !scene3d; }, [scene3d, ready]);
  useEffect(() => { const b = !!s.snap?.breached; if (b && !breached.current && s.tab === 'command' && s.replay === null && (s.view?.t ?? 0) < 1e5) setWipe({ mode: 'crack' }); breached.current = b; }, [s.snap?.breached]);
  const pick = (k: string) => { sound.start(); setWipe({ mode: storyOf(k).wipe, story: k }); }, grid = s.view ? s.view.power.sub : true;
  return <Guard><div className={`app ${scene3d ? '' : 'solid'} ${calm ? 'calm' : ''}`} data-tab={s.tab} data-grid={grid || s.tab === 'opening' ? 'up' : 'down'}><div className={`stage ${scene3d ? '' : 'off'}`} ref={stage} />
    {!ready && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', zIndex: 40, textAlign: 'center' }}><h2>{fail ? '3D could not start' : 'Building Meridian'}</h2><p className="soft" style={{ marginTop: 8 }}>{fail ? `${fail}. Try a current version of Chrome with hardware acceleration on.` : '754 buildings, 248 streets, one dam'}</p></div>}
    <nav className="bar"><button className="mark" onClick={() => { s.play(false); s.go('opening'); }} aria-label="Choose a story"><i />RESQ-X</button>{s.tab !== 'opening' && <><button className="now" onClick={() => { s.play(false); s.go('opening'); }}>{storyOf(s.story).title}<small>Change story</small></button><div className="tabs">{TABS.map(([k, l]) => <button key={k} aria-current={s.tab === k ? 'page' : undefined} onClick={() => { s.go(k); if (k === 'command' && s.film) live.engine?.setMode('director'); }}>{l}</button>)}</div></>}</nav>
    {ready && s.tab === 'opening' && <Menu pick={pick} />}{ready && s.tab === 'command' && <Command />}<Suspense fallback={null}>{ready && s.tab === 'comms' && <Comms />}{ready && s.tab === 'agents' && <Agents />}{ready && s.tab === 'analysis' && <Analysis />}{ready && s.tab === 'advisor' && <Advisor />}{ready && s.tab === 'render' && <RenderLab stats={stats} />}</Suspense>
    {s.toast && <div className={`toast surface ${s.toast.tone === 'warn' ? 'warn' : s.toast.tone === 'ok' ? 'good' : ''}`} role="status">{s.toast.text}</div>}
    {wipe && <Wipe key={wipe.mode + (wipe.story ?? '')} mode={wipe.mode} onMid={() => { const k = wipe.story; if (!k) return; useStore.getState().begin(k); setTimeout(() => useStore.getState().play(true), 250); }} onDone={() => setWipe(null)} />}</div></Guard>;
}
