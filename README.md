# RESQ-X

A dam fails above a city. The flood takes out the substation, the pumps stop, and the water rises faster. Ten autonomous agents have to contain a disaster that feeds itself, in a live 3D city.

Built for AIDE3313 Agent Based Modeling, Assignment 4.

**[Open the live simulation](https://resq-x-city.vercel.app)** · [API](https://resq-x-api.vercel.app/docs) · [Technical report](docs/RESQ-X_Report.pdf)

![The dam breach](docs/images/dam-breach.jpg)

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
| Scenario | Dam-break flood with cascading infrastructure failure |
| Agents | 10 in 7 roles: commander, 2 drones, 2 rescue boats, 2 ambulances, fire engine, engineer, logistics (6 or 12 selectable) |
| Communication | Publish-subscribe, 10 topics, 16 FIPA-style performatives |
| Coordination | Contract Net negotiation with emergency priority rules |
| Challenges | Road collapse, simultaneous emergencies, scarce fuel and parts, message delay and loss, agent failure |

## What each tab shows

| Tab | Purpose |
|---|---|
| City | The live 3D simulation. Break roads, start fires, cut power, jam radio or disable an agent |
| Communication | Every message as a 3D packet. Step through an auction and inspect the JSON, meaning and sequence diagram |
| Agents | Compare all agents, then see one agent's beliefs against the truth and why it acted |
| Analysis | Live measures against past runs and the 310 experiments |
| Advisor | LangGraph workflow with an NVIDIA model. It suggests, the commander decides |
| Render lab | 108 rendering techniques with their source files; many can be switched off live |

## How it works

![Architecture](docs/architecture.svg)

- `frontend/src/sim/` is the simulation: plain TypeScript, seeded, no rendering code. It runs in a Web Worker in the browser and in Node for experiments.
  - `world.ts` true state and cascade, `water.ts` flood solver, `agent.ts` field agents, `commander.ts` auctions and failure detection, `bus.ts` messaging, `nav.ts` A*, `metrics.ts` all measures
- `frontend/src/render/` is the Three.js city. `frontend/src/ui/` is the website.
- `backend/app/` is FastAPI: `graph.py` advisor workflow, `retrieval.py` knowledge index, `store.py` run history
- `experiments/` holds the runner and results

The language model never controls a vehicle and was not used in the experiments.

## Tests and experiments

```sh
cd frontend
npm test                 # 14 simulation tests, about a minute
npm run experiments      # 310 runs, about 3 minutes on 8 cores
cd ../backend
.venv/bin/python -m pytest -q tests
```

Results go to `experiments/results/`: `runs.csv`, `agents.csv`, `summary.json`, and a sample execution trace and message log. `python3 docs/build_report.py` rebuilds the report (needs Google Chrome).

## Three-minute demo

1. Press **Break the dam** and watch the breach and the blackout.
2. Open **Communication**, choose **Walk an auction** and step through the bids.
3. In **City**, select a boat and disable it. Watch it go silent, be declared lost and have its work re-auctioned.
4. Disable the commander. Another agent takes command.
5. Open **Agents** to compare what one agent believes with the truth.
6. Finish in **Analysis** with negotiation against the nearest-unit baseline.

## Performance

Measured in Chrome at 1440×820 on an Intel MacBook Pro with a Radeon Pro 5500M: 36 to 46 fps on the High preset and about 30 fps on Cinematic. Resolution drops automatically if the frame rate falls.

## Deployment

The frontend and backend are separate Vercel projects. Set `VITE_API_BASE` when building the frontend, and `WEB_ORIGIN` and `NVIDIA_API_KEY` on the backend. On Vercel the backend's SQLite file is temporary, so each browser keeps its own run history.

## Limits

This is a fictional city with simplified physics and assumed survival rates. It has not been validated against a real disaster and must not be used for emergency decisions.

## Credits

Brick, concrete, asphalt and grass photographs in `frontend/public/tex` are Poly Haven textures (CC0). All buildings, vehicles and terrain are generated in code. The flood solver follows Bates, Horritt and Fewtrell (2010), *Journal of Hydrology* 387, 33–45.
