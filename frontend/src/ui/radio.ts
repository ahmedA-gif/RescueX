import { city } from '../sim/geo';
import type { Message } from '../sim/types';
/** Turns the agents' real messages into what a person would hear on the radio. Each line keeps the id of the message it came from. */
export interface Line { id: string; who: string; text: string; tick: number; weight: number }
export const callsign = (id: string) => id === 'emergency-line' ? 'Caller' : id === 'commander' ? 'Command' : id.replace(/^./, c => c.toUpperCase()).replace('-', ' ');
export const street = (edge: number) => city.edges[edge]?.name ?? 'the city';
const what = (e: any) => ({ fire: e.asset ? 'fire at the substation' : `fire on ${street(e.edge)}`, rubble: `collapsed building on ${street(e.edge)}`, flood: `people cut off by water on ${street(e.edge)}`, medical: `casualties on ${street(e.edge)}`, handover: `patients waiting on ${street(e.edge)}`, substation: 'substation down', pump: 'pump station down', road: `${street(e.ref ?? e.edge)} is broken`, hospital_fuel: 'hospital generators need fuel', tower_fuel: 'radio tower needs fuel', rebuild: `building down on ${street(e.edge)}`, unit: `${callsign(e.asset ?? 'crew')} is out of action` } as Record<string, string>)[e.kind] ?? 'incident';
const ask = (k: string, e: any) => ({ blaze: `Need an engine for the ${what(e)}.`, extinguish: `Who can take the ${what(e)}?`, dig: `Need a rescue crew at the ${what(e)}.`, triage: `Need an ambulance standing by on ${street(e.edge)}.`, rescue: `Who can reach the ${what(e)}?`, medical: `Need an ambulance, ${what(e)}.`, repair_substation: 'Who can repair the substation?', power_pump: 'Who can get the pumps running?', clear_road: `Who can rebuild ${street(e.ref ?? e.edge)}?`, refuel_hospital: 'The hospital needs fuel. Who has some?', refuel_tower: 'The radio tower is running out. Who has fuel?', rebuild: `Who can start rebuilding on ${street(e.edge)}?`, recover_unit: `${callsign(e.asset ?? 'A crew')} is down. Who can get it going again?` } as Record<string, string>)[k] ?? `Who can take the ${what(e)}?`;
export function radio(m: Message): Line | null {
  const c = m.content, L = (text: string, weight = 1): Line => ({ id: m.id, who: m.sender, text, tick: m.tick, weight });
  switch (m.performative) {
    case 'inform': if (m.sender === 'emergency-line' && c.emergency) return c.source === 'phone call' ? L(`There's ${({ fire: 'a building on fire', rubble: 'a building down with people under it', flood: 'water everywhere, people are trapped', medical: 'someone badly hurt' } as any)[c.emergency.kind] ?? 'an emergency'} on ${street(c.emergency.edge)}!`, 3) : L(`${what(c.emergency).replace(/^./, (x: string) => x.toUpperCase())}.`, 2);
      if (c.arrived) return L('On scene.', 2); if (c.taskDone) return L(c.result === 'complete' ? 'Job done, we are clear.' : 'Clear.', 2); if (c.agentDown) return L(`We have lost ${callsign(c.agentDown)}. Its work goes back to auction.`, 3); if (c.actingCommander) return L(m.sender === 'commander' ? 'Command is back. I have the board.' : 'Command is silent. I am taking over.', 3); if (c.restored === 'substation') return L('Mains power is back on.', 3); return null;
    case 'cfp': return L(ask(c.kind, c.emergency), 2);
    case 'propose': return L(`I can be there in ${Math.round(c.etaSec)} seconds.`, 1);
    case 'refuse': return /route|depot|reserve/.test(c.reason ?? '') ? L(`Can't take it: ${c.reason}.`, 1) : null;
    case 'accept-proposal': return L(`${callsign(m.receiver[0])}, it's yours. Go.`, 3);
    case 'disconfirm': return c.evidence ? L(`That route is no good, ${c.evidence.name} is ${c.evidence.collapsed ? 'gone' : 'under water'}.`, 2) : c.counter ? L(`I'm closer. I can do it in ${Math.round(c.counter.etaSec)} seconds.`, 2) : null;
    case 'failure': return c.preempted ? L('Something more urgent just came in. Switching.', 1) : L(`Can't do it: ${c.reason}.`, 2);
    case 'request': return c.mutualAid ? L(`We are stretched. Send ${c.count} more ${{ fire: 'fire', ambulance: 'ambulance', engineer: 'engineering', boat: 'boat', logistics: 'supply' }[c.mutualAid as string] ?? ''} crew${c.count > 1 ? 's' : ''} from the next city.`, 3) : c.verify ? L(`${callsign(m.receiver[0])}, get eyes on ${c.verify.label.toLowerCase()}.`, 1) : c.meetAt ? L(`${callsign(m.receiver[0])}, meet me on dry ground. ${c.patients} injured aboard.`, 2) : c.dispatch ? L(`${callsign(m.receiver[0])}, go.`, 2) : null;
    default: return null;
  }
}
