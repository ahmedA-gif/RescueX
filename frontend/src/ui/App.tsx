import { Component, useEffect, useRef, useState, type ReactNode } from 'react';
import { Engine } from '../render/engine';
import { checkApi, live, useStore, type Tab } from './store';
import { Command } from './Command';
import { Comms } from './Comms';
import { Agents } from './Agents';
import { Analysis } from './Analysis';
import { Advisor } from './Advisor';
import { RenderLab } from './RenderLab';
import { Wipe } from './Wipe';

const TABS: [Tab, string][] = [['command', 'City'], ['comms', 'Communication'], ['agents', 'Agents'], ['analysis', 'Analysis'], ['advisor', 'Advisor'], ['render', 'Render lab']];
const calm = matchMedia('(prefers-reduced-motion:reduce)').matches;
function Opening({ enter }: { enter: () => void }) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => { const el = box.current!, f = () => live.engine?.introAt(el.scrollTop / Math.max(1, el.scrollHeight - el.clientHeight)); f(); el.addEventListener('scroll', f, { passive: true }); return () => el.removeEventListener('scroll', f); }, []);
  return <div className="open" ref={box} tabIndex={0} aria-label="Introduction"><section className="leaf"><h1>RESQ-X</h1><p>One city, one river, one dam. Tonight the dam fails. Ten autonomous agents have to hold the city together.</p><div className="acts"><button className="btn go" onClick={enter}>Break the dam</button><button className="btn" onClick={() => { live.engine?.preset('city'); useStore.getState().go('command'); }}>Go to the simulator</button></div></section>
    <section className="leaf"><h2>The water takes the power. The dark brings more water.</h2><p>Flooding shorts the substation. The pumps stop, so the flood deepens. The hospital runs on fuel. The radio tower runs on a battery. Every failure feeds the next one.</p></section>
    <section className="leaf"><h2>Nobody is driving.</h2><p>Drones, boats, ambulances and engineers sense, bid, argue and change their minds. Each one knows only what it has seen or been told, and sometimes it is wrong.</p></section>
    <section className="leaf"><h2>Now break it.</h2><p>Collapse bridges. Jam the radio. Take out any agent you like, even the commander. Then watch what the others do about it.</p><div className="acts"><button className="btn go" onClick={enter}>Release the water</button></div></section></div>;
}
class Guard extends Component<{ children: ReactNode }, { e: string }> { state = { e: '' }; static getDerivedStateFromError(e: Error) { return { e: e.message }; } render() { return this.state.e ? <div className="page"><div className="wrap"><h2>This view stopped</h2><p className="lead">{this.state.e}</p><button className="btn go" style={{ marginTop: 16 }} onClick={() => location.reload()}>Reload</button></div></div> : this.props.children; } }
export function App() {
  const stage = useRef<HTMLDivElement>(null), s = useStore(), [ready, setReady] = useState(false), [fail, setFail] = useState(''), [wipe, setWipe] = useState<'flood' | 'crack' | null>(null), [stats, setStats] = useState<any>(null); const breached = useRef(false);
  useEffect(() => { const h = location.hash.slice(1) as Tab; if ([...TABS.map(t => t[0]), 'opening'].includes(h)) s.set({ tab: h }); checkApi(); const t = setTimeout(() => { try { const E = new Engine(stage.current!); live.engine = E; E.calm = calm; E.onStats = setStats; (window as any).__resqx = { E, live, store: useStore }; setReady(true); useStore.getState().init(); if (h && h !== ('opening' as Tab)) E.preset('city'); } catch (e: any) { setFail(e?.message ?? 'WebGL could not start'); } }, 60); return () => clearTimeout(t); }, []);
  const scene3d = s.tab === 'opening' || s.tab === 'command' || s.tab === 'render'; useEffect(() => { if (live.engine) live.engine.paused = !scene3d; }, [scene3d, ready]);
  useEffect(() => { const b = !!s.snap?.breached; if (b && !breached.current && s.tab === 'command' && s.replay === null) setWipe('crack'); breached.current = b; }, [s.snap?.breached]);
  const enter = () => setWipe('flood'), grid = s.view ? s.view.power.sub : true, p = s.view?.power;
  return <Guard><div className={`app ${scene3d ? '' : 'solid'} ${calm ? 'calm' : ''}`} data-grid={grid || s.tab === 'opening' ? 'up' : 'down'}><div className={`stage ${scene3d ? '' : 'off'}`} ref={stage} />
    {!ready && <div style={{ position: 'absolute', inset: 0, display: 'grid', placeContent: 'center', zIndex: 40, textAlign: 'center' }}><h2>{fail ? '3D could not start' : 'Building Meridian'}</h2><p className="soft" style={{ marginTop: 8 }}>{fail ? `${fail}. Try a current version of Chrome with hardware acceleration on.` : '754 buildings, 248 streets, one dam'}</p></div>}
    <nav className="bar"><button className="mark" onClick={() => s.go('opening')} aria-label="RESQ-X introduction"><i />RESQ-X</button><div className="tabs">{TABS.map(([k, l]) => <button key={k} aria-current={s.tab === k ? 'page' : undefined} onClick={() => { if (s.tab === 'opening') live.engine?.preset('city'); s.go(k); }}>{l}</button>)}</div>{s.tab !== 'opening' && <div className="grid-state"><span className={`lamp ${p && !p.sub ? 'bad' : ''}`}>Grid</span><span className={`lamp ${p && p.pumps.some(x => !x) ? p.pumps.some(x => x) ? 'mid' : 'bad' : ''}`}>Pumps</span><span className={`lamp ${p && !p.hospital ? p.hospitalFuel > 0 ? 'mid' : 'bad' : ''}`}>Hospital{p && !p.hospital ? ` ${Math.round(p.hospitalFuel)} s` : ''}</span><span className={`lamp ${p && (!p.tower || s.view?.jam) ? 'bad' : p && !p.sub ? 'mid' : ''}`}>Radio</span></div>}</nav>
    {ready && s.tab === 'opening' && <Opening enter={enter} />}{ready && s.tab === 'command' && <Command />}{ready && s.tab === 'comms' && <Comms />}{ready && s.tab === 'agents' && <Agents />}{ready && s.tab === 'analysis' && <Analysis />}{ready && s.tab === 'advisor' && <Advisor />}{ready && s.tab === 'render' && <RenderLab stats={stats} />}
    {s.toast && <div className={`toast surface ${s.toast.tone === 'warn' ? 'warn' : s.toast.tone === 'ok' ? 'good' : ''}`} role="status">{s.toast.text}</div>}
    {wipe && <Wipe key={wipe} mode={wipe} onMid={() => { if (wipe === 'flood') { useStore.getState().go('command'); live.engine?.preset('dam'); setTimeout(() => useStore.getState().play(true), 500); } }} onDone={() => setWipe(null)} />}</div></Guard>;
}
