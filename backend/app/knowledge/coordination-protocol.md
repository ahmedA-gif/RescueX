# Coordination protocol

## Contract Net auction
The commander sends a call for proposals to capable units. Each unit scores survival gain, capability, arrival time, fuel margin, capacity and confidence, minus route risk. The commander multiplies utility by a trust factor and awards the highest valid score.

## Trust
Trust falls when a unit arrives later than it promised. A unit with slightly lower utility but better trust can win. Trust is a running average, so one late arrival has a limited effect.

## Leases
Every award carries a lease number and an expiry time. Heartbeats renew it. When a unit goes silent the lease is withdrawn and the task returns to auction. A returning unit with an old lease must drop the task.

## Challenges
Any agent may challenge an assignment. A drone can show that the route is blocked. An idle unit can prove it would arrive much sooner. The commander upholds a time challenge only if the challenger needs less than 60 percent of the remaining time.

## Failure detection
Heartbeats are sent every two seconds. After about six seconds of silence the commander asks whether the unit is active. After about ten seconds it declares the unit lost, or later if the radio network is degraded.

## Commander loss
If the commander goes silent the next living agent in rank order takes command and rebuilds the task board from what it has heard.

## Advice limits
The advisor may raise a single open task by at most 0.20 priority and only once per task. It cannot assign units, cancel tasks or change routes.
