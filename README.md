# RESQ-X

A tower burns, a building falls, a dam fails. Ten autonomous agents talk, bid for work and run the rescue in a live 3D city, while a film-style camera follows them.

Built for AIDE3313 Agent Based Modeling, Assignment 4.

**[Open the live simulation](https://resq-x-city.vercel.app)** · [API](https://resq-x-api.vercel.app/docs) · [Technical report](docs/RESQ-X_Report.pdf)

![Crews fighting the tower fire](docs/images/tower-fire.jpg)

| | |
|---|---|
| ![An apartment block coming down in the earthquake, with messages arcing between agents](docs/images/earthquake.jpg) | ![A fire the player started, with two engines and an ambulance](docs/images/your-disaster.jpg) |

## Five stories

| Story | What happens |
|---|---|
| Tower on fire | A gas blast in a riverside tower, with people trapped above the flames |
| Nine seconds | An earthquake drops three buildings and a bridge. An aftershock follows |
| The dam fails | The flood takes the streets, then the power, then the radio. The experiments use this disaster without backup crews and with fewer repairs |
| Lights out | The substation explodes and the hospital runs on limited generator fuel |
| Your disaster | A quiet city with every crew at its station. Click any building, road or bridge to break it |

Only the first events of a story are scripted. Who responds, in what order and by which route is decided by the agents. The agents also repair what broke, and a story ends when the city works again. Then the same disaster is run again with the other dispatch strategy and both results are shown.

## Recovery

Every story and free play can recover completely, whatever you break. The agents do the work:

![Engineers lifting a fallen bridge back into place](docs/images/recovery.jpg)

- **Backup crews.** When jobs wait and no suitable crew is free, the commander asks the next city for help. Up to eight extra crews drive in, bid like everyone else, and go home when the work is done.
- **Broken crews are repaired.** A crew that goes silent is declared lost, its work is re-auctioned, and an engineer is sent to fix it. A lost commander gets the task board back on return.
- **The city is rebuilt.** Engineers restore power and pumps, lift bridges back into place and rebuild fallen buildings. Streets drain faster once the pumps run. The depot is resupplied.
- **City health** at the top left shows how much of the city works, from 0 to 100%.

Crews follow road rules: they keep right, keep a gap, take junctions one at a time, pass parked vehicles down the middle and park in a free kerb slot (`traffic.ts`).

In 40 random sessions of 5 to 16 disasters each, the city always recovered to 100%, in about 7.5 simulated minutes at the median. Crew vehicles overlapped in less than 0.1% of simulation steps.

These rules apply to the stories and free play. The published experiments leave them out, so their results have not changed.

**Main result:** under high load, Contract Net negotiation raised survival by 4.6 percentage points over nearest-unit dispatch (95% interval ±2.8, 10 paired seeds). Under low load there was no clear difference. See the [technical report](docs/RESQ-X_Report.pdf).

## Run it

You need Node.js 20+ and Python 3.12.

```sh
cd frontend
npm install
npm run dev
```

Open http://localhost:5180. The simulation runs entirely in the browser, so this is enough for everything except the language-model features.

For the advisor, start the backend in a second terminal:

```sh
cd backend
python3 -m venv .venv
.venv/bin/pip install -r requirements.txt -r requirements-dev.txt
cp .env.example .env        # then add your NVIDIA_API_KEY
.venv/bin/python -m uvicorn app.main:app --port 8031
```

## Group configuration

| | |
|---|---|
| Scenario | Dam-break flood with cascading infrastructure failure (experiments), plus three more stories and free play |
| Agents | 10 in 7 roles: commander, 2 drones, 2 rescue boats, 2 ambulances, fire engine, engineer, logistics (6 or 12 selectable) |
| Communication | Publish-subscribe, 10 topics, 16 FIPA-style performatives |
| Coordination | Contract Net negotiation with emergency priority rules |
| Challenges | Road collapse, simultaneous emergencies, scarce fuel and parts, message delay and loss, agent failure |

## What each tab shows

| Tab | Purpose |
|---|---|
| City | The live 3D simulation. Click a building, road or crew to act on it. **Take the camera** or drag to look around, **Film camera** to hand it back |
| Messages | Every message as a 3D packet. Step through an auction and inspect the JSON, meaning and sequence diagram |
| Agents | Compare all agents, then see one agent's beliefs against the truth and why it acted |
| Results | Live measures against past runs of the same story and the 310 experiments |
| Advisor | LangGraph workflow with an NVIDIA model. It suggests, the commander decides |
| Graphics | 133 rendering techniques with their source files; many can be switched off live |

## How it works

![Architecture](docs/architecture.svg)

- `frontend/src/sim/` is the simulation: plain TypeScript, seeded, no rendering code. It runs in a Web Worker in the browser and in Node for experiments.
  - `world.ts` true state and cascade, `water.ts` flood solver, `agent.ts` field agents, `commander.ts` auctions and failure detection, `bus.ts` messaging, `nav.ts` A*, `traffic.ts` road rules, `metrics.ts` all measures
- `frontend/src/render/` is the Three.js city. `frontend/src/ui/` is the website.
- `backend/app/` is FastAPI: `graph.py` advisor workflow, `retrieval.py` knowledge index, `store.py` run history
- `experiments/` holds the runner and results

The language model never controls a vehicle and was not used in the experiments.

## Tests and experiments

```sh
cd frontend
npm test                 # 22 simulation tests, about a minute
npm run experiments      # 310 runs, about 3 minutes on 8 cores
cd ../backend
.venv/bin/python -m pytest -q tests
```

Results go to `experiments/results/`: `runs.csv`, `agents.csv`, `summary.json`, and a sample execution trace and message log. `python3 docs/build_report.py` rebuilds the report (needs Google Chrome).

## Four-minute demo

1. Start **Tower on fire**. Point out the radio lines: the commander asks, crews bid with their arrival time, the best bid wins.
2. Watch the crews arrive, bring people out and put the fire out. The end card compares negotiation with nearest-unit dispatch.
3. Open **Your disaster**, click a building and set it on fire. Then click a fire engine on its way and knock it out. Its work is re-auctioned and an engineer comes to repair it.
4. Use **Break something** to add an earthquake and a power cut. Watch backup crews arrive and City health climb back to 100%.
5. Open **Messages**, choose **Walk an auction** and step through the bids.
6. Open **Agents** to compare every agent and see what one of them believes against the truth.
7. Finish in **Results** with the experiments.

Keys: space pauses, F switches the film camera, Escape closes menus.

## Performance

Graphics time per frame during the earthquake, on an Intel MacBook Pro with a Radeon Pro 5500M in a 1024×628 view:

| Preset | Before | Now |
|---|---|---|
| High | 22.8 ms | 11.2 ms |
| Light | 11.2 ms | 6 to 7 ms |

- Computers with integrated graphics start on **Light**. Change it under the three dots, **Graphics**.
- The app runs at up to 60 frames a second in action, about 30 in the menu and 15 when nothing moves. It pauses when its browser tab is hidden.
- If the frame rate falls, the resolution is lowered when a short trial shows that it helps. If High stays too slow, the app switches to Light.

## Deployment

The frontend and backend are separate Vercel projects. Set `VITE_API_BASE` when building the frontend, and `WEB_ORIGIN` and `NVIDIA_API_KEY` on the backend. On Vercel the backend's SQLite file is temporary, so each browser keeps its own run history.

## Limits

This is a fictional city with simplified physics and assumed survival rates. It has not been validated against a real disaster and must not be used for emergency decisions.

## Credits

Brick, concrete, asphalt and grass photographs in `frontend/public/tex` are Poly Haven textures (CC0). All buildings, vehicles and terrain are generated in code. The flood solver follows Bates, Horritt and Fewtrell (2010), *Journal of Hydrology* 387, 33–45.
