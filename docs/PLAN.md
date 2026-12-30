# RESQ-X: Autonomous Disaster Intelligence & Digital Twin

Original implementation plan for AIDE3313 Assignment 4, kept for reference. The [README](../README.md) describes what was built. Main differences:

- Retrieval uses a small TF-IDF vector index instead of Chroma, because it runs on Vercel and the NVIDIA embedding models tested were unavailable.
- 310 experiment runs were made instead of 120.
- Past runs are kept in browser local storage, not IndexedDB.
- The technique list changed. The live list of 108, with source files, is in the Render lab.

## 1. The idea

A dam upstream of a city fails at night. Water floods the streets, a substation burns, a hospital runs out of power, and the pumps that were holding the water back stop working, so the flood gets worse. Ten autonomous agents have to contain a disaster that feeds itself.

**Research question:** when infrastructure failures cascade, how many lives does agent negotiation save compared with simply sending the nearest unit?

### What makes it different

RescueGrid (Assignment 3) already has a 3D city, 12 vehicles, road closures, weather, mission replay and a message view. RESQ-X must not look like version 2 of it. These five features separate them:

| | RescueGrid (A3) | RESQ-X (A4) |
|---|---|---|
| Disaster | Separate incidents placed by scenario | **One cascade**: water, power, fire, health and communications affect each other |
| Agents | Reasoning pipeline (observer, analyst, planner) dispatches vehicles | **Every vehicle is an agent** with private beliefs, goals and its own decisions |
| Allocation | One selected reasoning method per dispatch | **Contract Net** bidding, challenges, leases and re-auction |
| Knowledge | Shared simulation state | **Beliefs can be wrong or outdated**, and messages can be delayed or lost |
| Research | Compares prompting methods | Compares coordination strategies under cascading failure |

Reusable from A3: vehicle and building models (CC0 credits must be kept), textures, HDR sky and rendering lessons. The agent and simulation code should be new.

### Declared group configuration

| Item | Choice |
|---|---|
| Scenario | Dam-break flood with cascading infrastructure failure |
| Agents | 10 agents, 7 roles (6 and 12 in the scalability test) |
| Communication | Publish-subscribe with structured FIPA-style messages |
| Coordination | Hybrid: Contract Net negotiation plus emergency priority rules |
| Dynamic challenges | Road collapse, simultaneous emergencies, resource shortage, message delay, agent failure |

## 2. The cascade

```mermaid
flowchart LR
  Rain[Rain and dam breach] --> Flood[Flood depth rises]
  Flood --> Roads[Roads close or erode]
  Flood --> Sub[Substation shorts]
  Sub --> Fire[Fire spreads]
  Sub --> Power[Power lost]
  Power --> Hosp[Hospital on generator]
  Power --> Pumps[Drainage pumps stop]
  Pumps --> Flood
  Power --> Tower[Radio tower on battery]
  Tower --> Delay[Messages delayed or lost]
  Roads --> Trapped[Civilians trapped]
  Fire --> Trapped
  Hosp --> Deaths[Patients at risk]
```

The loop **flood → substation → pumps → flood** is the centre of the project. An agent that restores the pumps early can save more people than one that rushes to a visible rescue. No agent is told this. Whether the team discovers it is something the experiments measure.

| System | Model | Rule (starting values, calibrated later) |
|---|---|---|
| Water | Height-field grid, water flows to lower neighbours | Pumps and drains remove water while powered |
| Roads | Graph edges with depth and integrity | Ambulance blocked above 0.3 m; boats need at least 0.5 m; fast water erodes integrity until collapse |
| Power | Network of substation, lines and consumers | Substation trips when flooded and may ignite |
| Fire | Cellular spread by fuel, wind and wetness | Firefighter suppression lowers intensity |
| Hospital | Beds, oxygen, generator fuel | Without power or fuel, treatment slows and patients deteriorate |
| Radio | Tower coverage and battery | Weak coverage adds delay and packet loss |
| Civilians | Health, location, mobility, injury | Survival falls with time, water, smoke and untreated injury |

## 3. The ten agents

| Agent | Goal | Can do | Private state | Main limit |
|---|---|---|---|---|
| **Commander** ×1 | Minimise expected deaths | Rank emergencies, open auctions, settle conflicts | Task board belief, trust scores | Cannot move or rescue |
| **Drone** ×2 | Reduce uncertainty | Scan, find civilians, check roads, relay messages | Battery, last-seen map | Battery |
| **Rescue boat** ×2 | Evacuate flooded areas | Carry civilians across water | Seats, fuel, hull damage | Needs deep water |
| **Ambulance** ×2 | Stabilise and transport | Treat, carry, hand over at hospital | Patient condition, oxygen | Shallow water only |
| **Firefighter** ×1 | Contain fire | Suppress, rescue from smoke | Water tank, heat exposure | Tank volume |
| **Engineer** ×1 | Restore infrastructure | Repair substation, pumps, roads | Parts, repair skill estimate | Parts, live-power hazard |
| **Logistics** ×1 | Prevent shortages | Deliver fuel, oxygen, parts | Cargo, delivery promises | Cargo space |

**Collaboration is unavoidable.** A boat brings a victim to the water's edge, an ambulance must meet it there, the hospital needs fuel from logistics, and logistics needs a road the engineer has repaired.

### Agent loop

```
SENSE → UPDATE BELIEFS → READ INBOX → CHECK GUARDRAILS → GENERATE OPTIONS
      → SCORE UTILITY → COMMIT / BID / CHALLENGE → ACT → LEARN FROM RESULT
```

States: `IDLE, BIDDING, TRAVELLING, WORKING, TRANSPORTING, REFUELLING, REPLANNING, SUSPECT, FAILED`.

### Decision formulas

Every weight sits in one config file, so it can be explained in the viva and varied in sensitivity tests.

**Emergency priority**, all terms scaled to 0–1:

```
P = 0.40·lives_at_risk + 0.25·urgency + 0.25·cascade_impact + 0.10·waiting_time
```

`cascade_impact` is the share of critical services that depend on the failed asset, found by walking the infrastructure graph.

**Bid utility:**

```
U = 0.35·survival_gain + 0.20·capability_fit + 0.15·(1 − eta_norm)
  + 0.10·fuel_margin + 0.10·capacity_fit + 0.10·confidence − risk_penalty
```

**Navigation:** A* over the road or water graph. Edge cost is `length / speed × learned_delay_factor + risk`. The heuristic is straight-line distance divided by maximum speed. Learned factors never fall below 1, so the heuristic stays admissible.

### Learning from failed actions

| What is learned | How | Effect |
|---|---|---|
| Road delay factor | Moving average of actual ÷ expected travel time | Avoids routes that keep failing |
| Bidder trust | Promised ETA against actual ETA | Commander discounts optimistic bidders |
| Failed action memory | Action, location, reason and expiry time | Prevents repeating the same mistake |

This is simple online adaptation, not neural-network training. The report should say so. An experiment with learning switched off shows whether it helps.

## 4. Communication

Agents publish to topics and receive only what they subscribe to:

`hazard.flood` · `hazard.fire` · `civilians.found` · `roads.status` · `infra.power` · `task.auction` · `task.status` · `resources` · `heartbeat` · `command`

Directed replies such as a bid use the receiver's own inbox topic.

### Message format

```json
{
  "id": "msg-00482",
  "tick": 1264,
  "simTime": "00:02:06.4",
  "performative": "propose",
  "sender": "boat-1",
  "receiver": ["commander"],
  "topic": "task.auction",
  "protocol": "fipa-contract-net",
  "conversationId": "auction-0031",
  "inReplyTo": "msg-00479",
  "replyBy": 1280,
  "ontology": "resqx-disaster-v1",
  "content": {
    "taskId": "rescue-017",
    "etaSec": 41,
    "seatsFree": 4,
    "fuelMargin": 0.62,
    "confidence": 0.81,
    "utility": 0.74
  },
  "delivery": { "status": "delivered", "delayTicks": 3, "attempts": 1 }
}
```

### Performatives used

| Performative | Example in RESQ-X |
|---|---|
| `subscribe` | Ambulance subscribes to `civilians.found` |
| `inform` | Drone reports five trapped civilians |
| `cfp` | Commander opens an auction |
| `propose` | Boat bids with ETA and utility |
| `refuse` | Ambulance declines: water too deep |
| `accept-proposal` | Commander awards the task and lease |
| `reject-proposal` | Losing bidder is told why |
| `request` | Boat asks an ambulance to meet it |
| `agree` | Ambulance accepts the rendezvous |
| `query-if` | "Are you still active?" |
| `query-ref` | "Which bridge is open?" |
| `confirm` | Drone verifies a reported closure |
| `disconfirm` | Agent **challenges** a false assumption |
| `failure` | Road collapsed; task cannot finish |
| `cancel` | Commander withdraws a task |
| `not-understood` | Message failed schema validation |

### Negotiation with a challenge

```mermaid
sequenceDiagram
  participant D as Drone-1
  participant C as Commander
  participant B as Boat-1
  participant A as Ambulance-2
  D->>C: inform (5 trapped at school)
  C->>B: cfp (rescue-017)
  C->>A: cfp (rescue-017)
  B->>C: propose (ETA 41 s, U 0.74)
  A->>C: propose (ETA 25 s, U 0.79)
  C->>A: accept-proposal (lease 60 s)
  D->>C: disconfirm (Bridge 3 has collapsed)
  C->>A: cancel (route invalid)
  C->>B: accept-proposal (lease 60 s)
  B->>A: request (meet at east ramp)
  A->>B: agree
  B->>C: inform (task complete)
```

### 3D communication chamber

A full-screen view of the same live messages, not a separate animation:

- Ten agent nodes float around the commander, with topics as glowing rings.
- Each message is a light packet, coloured and shaped by performative. Delayed packets slow down; lost ones shatter.
- **Step mode:** Previous, Next, Play, and speed. One message is explained at a time.
- **Click a packet:** JSON, plain-language meaning, the trigger and the resulting decision.
- **Click an agent:** beliefs, inbox, outbox, current goal and scored options.
- **Click two agents:** only their conversation, shown as a sequence diagram.
- **Filters:** performative, topic, agent, conversation, failed delivery.
- A 2D accessible table shows the same data.

## 5. Failure recovery and guardrails

**Recovery sequence**

1. Every active agent sends a heartbeat every 2 simulated seconds.
2. After 3 missed heartbeats it is `SUSPECT`. The commander sends `query-if`, because the agent may only be out of range.
3. After 5 missed heartbeats or lease expiry it is `FAILED`. Its reservations are released.
4. The remaining work is auctioned again, keeping progress such as civilians already rescued.
5. If the agent returns, its old lease number is invalid, so two agents cannot own one task.
6. If the **commander** fails, the highest-ranked living agent becomes acting commander.

| Guardrail | Rule |
|---|---|
| Message validation | Schema checked; invalid messages get `not-understood` |
| Assignment validation | Capability, route, capacity and fuel rechecked at award |
| Resource limit | Reservations can never exceed stock |
| Fuel reserve | Must keep enough to reach a depot |
| Retry limit | 3 attempts, then escalate |
| Safety | Engineer cannot repair a live flooded substation; unsafe fire zones blocked |
| Human approval | Optional prompt for high-risk actions, with a safe default on timeout; off in experiments |
| Termination | Run ends when tasks are resolved, no progress is possible, or the tick limit is reached |

## 6. Full-stack architecture

```mermaid
flowchart TB
  subgraph Browser
    UI[React interface] --> Store[UI state]
    R3D[Three.js city] --> Store
    Comms[3D communication chamber] --> Store
    Worker[Simulation Web Worker] -->|snapshots and events| Store
    UI -->|commands| Worker
  end
  Core[Shared TypeScript simulation core] --> Worker
  Core --> CLI[Headless Node experiment runner]
  Store <-->|REST| API[FastAPI]
  CLI --> API
  API --> DB[(SQLite)]
  API --> LG[LangGraph advisor]
  LG --> Vec[(Chroma knowledge base)]
```

| Layer | Technology | Why |
|---|---|---|
| Simulation | Pure TypeScript, fixed 10 ticks/s, seeded random generator | Same code runs in browser and experiments; same seed gives same result |
| Threading | Web Worker | Heavy graphics cannot slow agent decisions |
| Interface | React, Vite, Tailwind, Motion | Same tools as A3 |
| 3D | Three.js, React Three Fiber, custom GLSL, WebGL2 | Required by brief; WebGL2 is the safer choice on your Intel Mac |
| Charts | Recharts | Live vs historical |
| API | FastAPI, Pydantic | Run storage, exports, advisor |
| Storage | SQLite | Survives Reset and restart |
| Agentic AI | LangGraph, Chroma | Advisor, retrieval, after-action report |
| Tests | Vitest, Pytest, Playwright | Logic, API and real browser |

**If the backend stops during the demo, the simulation still runs.** Finished runs wait in IndexedDB and sync later.

### Where the LLM fits

Rules control the agents. This keeps runs repeatable and fast. The LLM has three bounded jobs:

1. **Strategic advisor:** `observe → retrieve → propose → validate → reflect → respond`. It suggests priority changes, which the commander's validator can reject.
2. **Ask RESQ-X:** answers "Why did Boat-1 win?" from logged events, citing event IDs.
3. **After-action report:** summarises failures and lessons from the recorded run.

It is off in the main experiments. Its latency, tokens, cost and rejected suggestions are logged separately.

### API

| Method | Route | Purpose |
|---|---|---|
| POST | `/api/runs` | Save a completed run |
| GET | `/api/runs` | History with filters |
| GET | `/api/runs/{id}/events` | Replay log |
| GET | `/api/stats` | Mean, variation and confidence interval |
| GET | `/api/runs/{id}/export` | CSV or JSON |
| POST | `/api/advisor` | Advice from a compact snapshot |
| POST | `/api/runs/{id}/report` | After-action report |

### Data tables

`runs` (scenario, agent count, seed, config hash, start, end) · `events` (tick, type, agent, payload) · `messages` · `tasks` · `failures` · `metrics` · `experiments` · `advisor_calls`

### Folder structure

```
resq-x/
  packages/sim-core/    world, cascade, agents, protocol, metrics, rng
  apps/web/             pages, city, comms-chamber, shaders, dashboard
  apps/runner/          headless experiments
  services/api/         FastAPI, LangGraph, SQLite, knowledge base
  experiments/          configs, raw CSV, charts
  docs/                 report, architecture diagram, credits, screenshots
  tests/
```

## 7. Website and visual direction

**Signature idea: the interface runs on the city's power grid.** When the substation dies, panels flicker, switch to amber emergency lighting and lose decoration. When engineers restore power, the interface comes back district by district. The design tells the story instead of only decorating it.

| Screen | What happens |
|---|---|
| **1. Opening** | Quiet city at dusk. Scrolling moves toward the dam. It cracks, bursts, and the water wipes the page into the simulator |
| **2. Command** | Full-screen 3D city, agent strip, incident feed, Start, Pause, Resume, Reset |
| **3. Chaos controls** | Break road, ignite, cut power, jam radio, disable agent, surge flood |
| **4. Belief view** | Split screen: real city against what one agent believes |
| **5. Communication** | The 3D chamber with step mode and JSON |
| **6. Replay** | Timeline with decisions, failures and camera bookmarks |
| **7. Intelligence** | Live metrics, history, experiment charts |
| **8. Render lab** | Toggle each graphics technique before and after, proving it is real |

Style: near-black petrol surfaces, bone-white text, flood cyan, warning amber, and red **only** for lives at risk. Condensed display headings with a highly readable data font.

Limits: critical text never glitches, nothing flashes more than three times a second, and reduced-motion mode works throughout.

## 8. The 100 rendering techniques

Presets: **C** core, always on · **H** High · **X** Cinematic, for screenshots, replay and the trailer. Running all 100 at once would not be smooth on this Mac (Intel i9, 16 GB), so expensive effects switch on by preset or scene.

### Materials and textures
| # | Technique | Used for | Preset |
|---|---|---|---|
| 1 | PBR metallic-roughness materials | All surfaces | C |
| 2 | Normal maps | Asphalt, brick, concrete | C |
| 3 | Roughness maps | Wet and dry variation | C |
| 4 | Ambient occlusion maps | Building creases | C |
| 5 | Metalness maps | Vehicles, substation | C |
| 6 | Emissive maps | Windows, sirens | C |
| 7 | Displacement mapping | Rubble and dam face | H |
| 8 | Parallax occlusion mapping | Cracked roads | X |
| 9 | Detail normal blending | Close-up ground | H |
| 10 | Triplanar mapping | Cliffs and debris | C |
| 11 | Clearcoat | Vehicle paint | H |
| 12 | Subsurface scattering approximation | Leaves, skin, tents | H |
| 13 | Transmission and refraction | Glass and shallow water | X |
| 14 | Anisotropic texture filtering | Long roads | C |
| 15 | Texture atlasing | Signs and façades | C |
| 16 | Projected decals | Cracks, soot, markings | H |

### Procedural generation
| # | Technique | Used for | Preset |
|---|---|---|---|
| 17 | Gradient noise | Base variation | C |
| 18 | Fractal Brownian motion | Terrain and smoke | C |
| 19 | Voronoi noise | Cracks and glass | C |
| 20 | Domain warping | Mud and fire | C |
| 21 | Erosion noise | Riverbank and valley | C |
| 22 | Procedural textures | Concrete, dirt, rust | C |
| 23 | Procedural façades | Building windows | C |
| 24 | Procedural terrain heightfield | Valley and dam | C |
| 25 | Seeded object scattering | Trees, cars, debris | C |
| 26 | Spline-based geometry | Roads, cables, river | C |

### Lighting and shadows
| # | Technique | Used for | Preset |
|---|---|---|---|
| 27 | HDRI sky lighting | Whole scene | C |
| 28 | Prefiltered environment reflections | Metal and glass | C |
| 29 | Directional moon and sun light | Main light | C |
| 30 | Soft shadow filtering | City shadows | C |
| 31 | Cascaded shadow maps | Near and far shadows | H |
| 32 | Contact shadows | Vehicles | H |
| 33 | Screen-space ambient occlusion | Grounding objects | H |
| 34 | Hemisphere fill light | Night readability | C |
| 35 | Spotlights with cookies | Drone searchlights | H |
| 36 | Animated emergency lights | Vehicles | C |
| 37 | Fire light flicker | Burning buildings | C |
| 38 | Lightning illumination | Storm | C |
| 39 | Light probes | Local bounce approximation | X |
| 40 | Baked ambient occlusion | Static buildings | H |

### Water
| # | Technique | Used for | Preset |
|---|---|---|---|
| 41 | Wave shader (Gerstner waves) | Reservoir and river | C |
| 42 | Animated normals | Moving water surface | C |
| 43 | Simulation-driven water height | Actual flood depth | C |
| 44 | Flow maps | Current direction | H |
| 45 | Planar reflection | Main flood surface | H |
| 46 | Fresnel reflectance | Water edges | C |
| 47 | Depth-based absorption | Murky flood water | C |
| 48 | Shoreline foam | Buildings and kerbs | C |
| 49 | Caustics | Shallow lit water | X |
| 50 | Interactive ripples | Boats and debris | H |
| 51 | Boat wake trails | Rescue boats | C |
| 52 | Wetness mask | Previously flooded walls | C |
| 53 | Puddles | Streets in rain | H |

### Sky and atmosphere
| # | Technique | Used for | Preset |
|---|---|---|---|
| 54 | Atmospheric scattering | Dusk and dawn sky | C |
| 55 | Volumetric clouds | Storm ceiling | X |
| 56 | Volumetric fog | Valley | H |
| 57 | Height fog | Water level mist | C |
| 58 | Volumetric light shafts | Searchlights | H |
| 59 | Aerial perspective | Distant mountains | C |
| 60 | Cloud shadows | Terrain | H |
| 61 | Procedural lightning bolts | Storm | C |
| 62 | Star field | Clear opening | C |

### Particles and destruction
| # | Technique | Used for | Preset |
|---|---|---|---|
| 63 | GPU particles | Rain and embers | C |
| 64 | Soft particles | Smoke against buildings | H |
| 65 | Flipbook sprites | Fire and explosion | C |
| 66 | Curl-noise motion | Smoke and ash | H |
| 67 | Spark trails | Substation | C |
| 68 | Water spray and splash | Dam and boats | C |
| 69 | Pre-fractured meshes | Dam and bridges | C |
| 70 | Rigid-body debris | Falling pieces | H |
| 71 | Shockwave distortion | Explosion | H |
| 72 | Heat haze | Fire | H |
| 73 | Dissolve shader | Burning and collapse | C |
| 74 | Vertex animation | Power cables, trees | C |

### Environment and geometry performance
| # | Technique | Used for | Preset |
|---|---|---|---|
| 75 | Hardware instancing | Buildings, trees, cars | C |
| 76 | Alpha-cut foliage | Trees and grass | C |
| 77 | Wind shader | Foliage | C |
| 78 | Mesh level of detail | City | C |
| 79 | Billboard impostors | Distant trees | H |
| 80 | Frustum culling | Everything | C |
| 81 | Geometry batching | Street props | C |
| 82 | Mesh compression | Model downloads | C |
| 83 | Compressed GPU textures | Memory use | H |
| 84 | Dynamic resolution | Stable frame rate | C |

### Camera, post-processing and interface
| # | Technique | Used for | Preset |
|---|---|---|---|
| 85 | HDR render pipeline | Bright fire and sirens | C |
| 86 | Emission and bloom | Lights and messages | C |
| 87 | ACES filmic tone mapping | Final image | C |
| 88 | Colour grading | Calm, crisis, recovery | C |
| 89 | Motion blur | Dam break and replay | X |
| 90 | Depth of field | Story shots | X |
| 91 | Temporal or morphological antialiasing | Clean edges | C |
| 92 | Screen-space reflections | Wet streets | X |
| 93 | Film grain | Night mood | H |
| 94 | Vignette | Focus | H |
| 95 | Chromatic aberration | Impact moments only | X |
| 96 | Trauma-based camera shake | Dam and collapse | C |
| 97 | Spline camera animation | Opening and replay | C |
| 98 | Outline selection shader | Selected agent | C |
| 99 | Signed-distance-field text | Labels in 3D | C |
| 100 | Render-to-texture transitions | Page to city | H |

**On the website as well:** noise and domain warping (17–20) for panel damage, water shader (41–47) for the page wipe, dissolve (73) for alerts, instanced particles (63, 75) for messages, bloom (86) for the chamber, colour grading (88) linked to crisis level, SDF text (99) for 3D headings and scene transitions (100).

**Frame targets:** 60 fps on Core, 30 fps or more on High, and no promise on Cinematic. These are targets to test, not measured results.

## 9. Evaluation

### Metrics calculated from the event log

| Metric | Formula |
|---|---|
| Task completion rate | completed ÷ created × 100 |
| Average response time | Σ(first arrival − reported) ÷ responded emergencies |
| Detection delay | reported − occurred |
| Message count | total, per task, and by performative |
| Agent utilisation | productive ticks ÷ active ticks × 100 |
| Survival rate | civilians saved ÷ civilians at risk × 100 |
| Negotiation time | award − `cfp` |
| Conflict resolution rate | conflicts resolved ÷ detected |
| Recovery time | reassigned − failure |
| Failure detection accuracy | correct failure decisions ÷ all failure decisions |
| Belief accuracy | correct believed facts ÷ checked facts |
| Cascade containment | critical service time kept online ÷ total |
| Coordination overhead | messages ÷ completed tasks |
| Guardrail activity | blocked actions, grouped by reason |
| Fairness | variation in response time between districts |
| Advisor cost | latency, tokens and rejected suggestions |

Survival is reported **with** response time. A fast average can hide unanswered emergencies, so unanswered ones are always shown separately.

### Experiments

| Experiment | Conditions | Seeds each | Runs |
|---|---|---|---|
| 1. Normal | 10 agents | 10 | 10 |
| 2. Failure | Same seeds, active agent disabled | 10 | 10 |
| 3. Scalability | 6, 10, 12 agents × low, high load | 10 | 60 |
| 4. Ablation | Nearest-unit dispatch; no challenges; no learning; perfect communication | 10 | 40 |
| **Total** | | | **120** |

The brief requires five repeats; ten gives a better view of variation. Report mean, standard deviation, 95% confidence interval and paired differences on matching seeds.

**Hypotheses to test, not results:**

- H1: Contract Net saves more civilians than nearest-unit dispatch under high load.
- H2: Going from 10 to 12 agents helps less than going from 6 to 10.
- H3: Losing the engineer harms survival more than losing one of two ambulances.
- H4: Learning reduces repeated failed routes.

If a result contradicts a hypothesis, report it. That is stronger in a viva than perfect-looking numbers.

### Verification, validation and sensitivity

- **Verification:** same seed gives an identical event log; stock never goes negative; no task has two valid owners; every civilian is counted once.
- **Extreme tests:** no rain, no agents, unlimited fuel, total radio loss.
- **Validation:** compare flood and road limits with published guidance, and have someone unfamiliar with the project review behaviour. Full validation against a real disaster is outside scope.
- **Sensitivity:** vary each priority and bid weight by ±20%.
- **Emergence test:** switch off one local rule and check whether the group pattern disappears.

### AgentOps

Live traces, health status, message latency, alert rules, run comparison, config versioning and one-click return to the last stable configuration.

## 10. Course coverage

| Week | Where it appears |
|---|---|
| 1–2 | Autonomous agents, environment, states and rules |
| 3 | Utility planning and feedback loops |
| 4 | Advisor tools, retrieval and vector database |
| 5 | Private beliefs, short-term and long-term memory |
| 6 | Hybrid multi-agent pattern and termination |
| 7 | Disaster ontology and infrastructure knowledge graph |
| 8 | FIPA performatives and publish-subscribe |
| 9 | Reflection and self-correction after failure |
| 10 | LangGraph, with a written comparison to Mesa and NetLogo |
| 11 | Validation, sensitivity, guardrails, human approval |
| 12 | Emergence, collaboration, performance |
| 14 | Traces, monitoring, incident response, rollback |
| 15 | Repeated trials, uncertainty, cost, latency |

## 11. Build order

Each phase must pass its check before the next begins. Intelligence comes before spectacle, because agent work carries most of the rubric.

| Phase | Build | Passes when |
|---|---|---|
| 1. World | Seeded core, city graph, flood, power, fire, civilians | Same seed repeats exactly; the cascade happens without scripting |
| 2. Agents | Seven roles, beliefs, utility, A* | Agents finish single-role tasks alone |
| 3. Coordination | Message bus, Contract Net, challenge, conflict | A boat-to-ambulance handover completes |
| 4. Resilience | Heartbeat, leases, guardrails, learning | Any agent can be disabled without a stuck task |
| 5. Playable 3D | City, vehicles, controls, Core effects | Full run is clear and smooth |
| 6. AgentOps | Dashboard, history, communication chamber, replay | Every displayed number traces back to events |
| 7. Experiments | 120 headless runs, charts | Results reproduce from one command |
| 8. Spectacle | Opening, High and Cinematic effects, render lab | Frame targets checked on this Mac |
| 9. AI advisor | LangGraph, retrieval, Ask RESQ-X | Bad advice is blocked and logged |
| 10. Submission | 4–5 page report, diagram, screenshots, setup guide | Clean install works from the README |

**If time runs short, cut in this order:** Cinematic effects, LLM advisor, High effects. Never cut communication, recovery or experiments.

Deadline: 6 January 2027. Aim to freeze features by 4 January, leaving time for the group to test, understand the code and rehearse.

## 12. Rubric check

| Component | Marks | Main evidence |
|---|---|---|
| 3D simulation and changing environment | 15 | Live cascade and chaos controls |
| Agent design and decisions | 15 | Belief view and scored options |
| Communication and context | 15 | 3D chamber, JSON, private beliefs |
| Collaboration and allocation | 20 | Auctions, challenges, handovers |
| Adaptation and recovery | 15 | Agent disabled live, task re-auctioned |
| Monitoring and experiments | 15 | 120 runs, history comparison |
| Report and demo | 5 | Report and script below |

## 13. Four-minute demo

1. **0:00** Dam breaks and floods the city.
2. **0:35** Drone finds civilians. Follow the auction in the communication chamber.
3. **1:15** Break a bridge. The drone challenges the assignment and the task moves.
4. **1:55** Let the instructor disable any agent. Show detection and re-auction.
5. **2:40** Open belief view to compare truth with what an agent believed.
6. **3:10** Engineer restores the substation. City and interface light up again.
7. **3:35** Show negotiation against nearest-unit results across seeds.

## 14. Risks

| Risk | Response |
|---|---|
| Looks like RescueGrid | New valley city, cascade, belief view and peer agents; new simulation code |
| Similar to the brief's flood example | Document the cascade and hybrid protocol clearly; confirm with instructor |
| 100 effects slow the demo | Presets, dynamic resolution, recorded backup video |
| Agents deadlock | Leases, retry limits, stuck-task detector |
| Graphics hide the intelligence | Belief view and decision explanations on the main screen |
| A group member cannot explain the code | Give each member one subsystem and one viva walkthrough |

## 15. Limits to state honestly

RESQ-X is a **simulated** digital twin of a fictional city. It has no live sensor feed, simplified water and fire physics, and assumed survival rates. It demonstrates coordination research and is not suitable for real emergency decisions.
