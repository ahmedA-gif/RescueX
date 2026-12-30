# Response doctrine
These notes were written for the RESQ-X simulator. They describe how the simulated agents should behave and are not real emergency guidance.

## Break the cascade first
The substation feeds both pump stations, the hospital and the radio tower. When it trips, stopped pumps let the flood deepen, which closes more streets. A mobile generator at a pump station restores drainage without waiting for the substation. Raising a pump task is justified when floodwater is still spreading and no unit is assigned to the pumps.

## Substation repair conditions
An engineer cannot repair the substation while it is burning or when water at the site is deeper than 0.95 metres. Send the fire engine first, and restart the pumps so the water falls. Repeated failed repair attempts waste the only engineer.

## Hospital generator
The hospital generator starts with about 230 seconds of fuel. Each delivery adds 300 seconds. When fuel runs out, 24 critical patients begin to deteriorate. Fuel delivery should be raised when less than 130 seconds remain and logistics is not already on the way.

## Radio tower
The tower battery lasts about 170 seconds after mains power is lost. When it dies, messages are delayed, some are lost and emergency calls stop arriving. Fuel at the tower restores normal communication. Drones within range act as relays.

## Water rescue priority
Prefer sites with more people, more injured and verified reports. Rescue boats carry six. People in deep water deteriorate faster, and the injured nearly twice as fast. Two boats should not be sent to the same building unless more than six people are waiting.

## Medical handover
A boat carrying injured people lands them at dry ground and asks an idle ambulance to meet it. Ambulances cannot pass water deeper than 0.3 metres. If no ambulance is free, the landing point becomes a medical task.

## Fires
Unchecked fires spread to buildings within about 40 metres. A fire with people inside has very high urgency. A substation fire blocks power repair, so it carries cascade impact as well.
