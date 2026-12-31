export type Role = 'commander' | 'drone' | 'boat' | 'ambulance' | 'fire' | 'engineer' | 'logistics';
export type AgentState = 'IDLE' | 'BIDDING' | 'TRAVELLING' | 'WORKING' | 'TRANSPORTING' | 'REFUELLING' | 'REPLANNING' | 'SCANNING' | 'FAILED';
export type Performative = 'subscribe' | 'inform' | 'cfp' | 'propose' | 'refuse' | 'accept-proposal' | 'reject-proposal' | 'request' | 'agree' | 'query-if' | 'query-ref' | 'confirm' | 'disconfirm' | 'failure' | 'cancel' | 'not-understood';
export const PERFORMATIVES: Performative[] = ['subscribe', 'inform', 'cfp', 'propose', 'refuse', 'accept-proposal', 'reject-proposal', 'request', 'agree', 'query-if', 'query-ref', 'confirm', 'disconfirm', 'failure', 'cancel', 'not-understood'];
export type Topic = 'hazard.flood' | 'hazard.fire' | 'civilians.found' | 'roads.status' | 'infra.power' | 'task.auction' | 'task.status' | 'resources' | 'heartbeat' | 'command';
export const TOPICS: Topic[] = ['hazard.flood', 'hazard.fire', 'civilians.found', 'roads.status', 'infra.power', 'task.auction', 'task.status', 'resources', 'heartbeat', 'command'];

export interface Message {
  id: string; tick: number; performative: Performative; sender: string; receiver: string[]; topic: Topic;
  protocol: string; conversationId: string; inReplyTo?: string; replyBy?: number; ontology: string;
  content: Record<string, any>;
  delivery: { status: 'pending' | 'delivered' | 'partial' | 'lost'; delayTicks: number; attempts: number; lostTo: string[]; relay?: string };
}
export type TaskKind = 'rescue' | 'medical' | 'extinguish' | 'repair_substation' | 'power_pump' | 'clear_road' | 'refuel_hospital' | 'refuel_tower' | 'blaze' | 'dig' | 'triage' | 'rebuild' | 'recover_unit';
export type EmergencyKind = 'rubble' | 'flood' | 'medical' | 'handover' | 'fire' | 'substation' | 'pump' | 'road' | 'hospital_fuel' | 'tower_fuel' | 'rebuild' | 'unit';

export interface Person { hp: number; limit: number; injured: boolean; state: 'waiting' | 'aboard' | 'safe' | 'dead'; /** Carried out of the building, waiting beside it for an ambulance. */ out?: boolean }
export interface Emergency {
  id: string; kind: EmergencyKind; x: number; z: number; edge: number; t: number; district: number; building?: number;
  people: Person[]; occurred: number; reported?: number; arrived?: number; resolved?: number; outcome?: 'resolved' | 'lost';
  asset?: string; ref?: number; label: string; /** Major incident: several units are sent at once. 1 = two crews and an ambulance, 2 = three crews and two ambulances. */ rapid?: number; /** Share of a rebuilding job that is done. */ progress?: number;
}
export interface Lease { agent: string; token: number; expires: number }
export interface Task {
  id: string; emergency: string; kind: TaskKind; status: 'open' | 'auction' | 'awarded' | 'active' | 'done' | 'failed'; priority: number; terms: Record<string, number>;
  created: number; lease?: Lease; attempts: number; retryAt: number; auction?: string; deadline?: number; bids: Bid[]; excluded: Record<string, number>; done?: number; boost: number; boostWhy?: string; /** Position in a joint response: 0 leads, higher numbers support. */ slot?: number;
}
export interface Bid { agent: string; msg: string; tick: number; utility: number; eta: number; terms: Record<string, number>; route: number[]; preempt?: string; score?: number }
export interface Option { label: string; score: number; terms?: Record<string, number>; chosen?: boolean }
export interface Decision { tick: number; kind: string; why: string; options: Option[] }
export interface RoadBelief { depth: number; blocked: boolean; collapsed: boolean; tick: number; src: string }
export interface SimEvent { tick: number; type: string; agent?: string; data: Record<string, any> }

export interface Flags { negotiation: boolean; challenge: boolean; learning: boolean; perfectComms: boolean }
export type Scenario = 'dam' | 'inferno' | 'quake' | 'blackout' | 'sandbox';
export interface SimConfig { /** Left out for the dam break used in the experiments. */ scenario?: Scenario; seed: number; agents: 6 | 10 | 12; load: 'low' | 'high'; duration: number; flags: Flags; failure?: { tick: number; agent: string }; label: string }
export type Command =
  | { type: 'collapse'; edge: number } | { type: 'ignite'; building: number } | { type: 'cutpower' } | { type: 'jam'; on: boolean }
  | { type: 'disable'; agent: string } | { type: 'revive'; agent: string } | { type: 'surge' } | { type: 'casualty'; building: number } | { type: 'demolish'; building: number } | { type: 'breach' } | { type: 'quake' }
  | { type: 'advise'; task: string; boost: number; why: string };

export interface Metrics {
  created: number; completed: number; failed: number; completionRate: number; avgResponse: number; unanswered: number; responded: number; detectionDelay: number;
  messages: number; coordMessages: number; lost: number; byPerformative: Record<string, number>; utilisation: number; atRisk: number; saved: number; dead: number; survival: number;
  negotiationTime: number; conflicts: number; conflictsResolved: number; conflictRate: number; recoveryTime: number; failuresDetected: number; falseAlarms: number; detectionAccuracy: number;
  beliefAccuracy: number; containment: number; overhead: number; guardrails: Record<string, number>; guardrailTotal: number; challenges: number; challengesUpheld: number; replans: number; reassigned: number; fairness: number;
}
export interface AgentMetrics {
  id: string; role: Role; completed: number; failed: number; bids: number; won: number; refused: number; sent: number; received: number; utilisation: number; distance: number; replans: number; helped: number; beliefAccuracy: number; avgUtility: number; etaError: number; blocked: number; idle: number; travelling: number; working: number;
}
export const WEIGHTS = {
  priority: { lives: 0.4, urgency: 0.25, cascade: 0.25, waiting: 0.1 },
  bid: { survival: 0.35, capability: 0.2, eta: 0.15, fuel: 0.1, capacity: 0.1, confidence: 0.1 },
};
export type Weights = typeof WEIGHTS;
export const TPS = 10;
