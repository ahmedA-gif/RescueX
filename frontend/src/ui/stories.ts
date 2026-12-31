import type { Mood } from '../render/engine';
/** The five ways into the city. `key` matches the simulation's scenario name. */
export interface Story { key: string; title: string; line: string; goal: string; before: string; place: string; duration: number; speed: number; mood: Mood; wipe: 'burn' | 'crack' | 'flood' | 'dark' }
export const STORIES: Story[] = [
  { key: 'inferno', title: 'Tower on fire', line: 'A gas blast rips open a riverside tower. People are trapped above the flames.', goal: 'Get everyone out before the fire climbs', before: 'An ordinary evening on the West Embankment.', place: 'West Embankment', duration: 500, speed: 2, mood: 'dusk', wipe: 'burn' },
  { key: 'quake', title: 'Nine seconds', line: 'The ground shakes for nine seconds. Buildings come down, and a bridge goes with them.', goal: 'Dig people out, then rebuild the city', before: 'Nobody in Meridian feels it coming.', place: 'Meridian, both banks', duration: 700, speed: 2, mood: 'dusk', wipe: 'crack' },
  { key: 'dam', title: 'The dam fails', line: 'The wall above the city gives way. Water takes the streets, then the power, then the radio.', goal: 'Keep the city alive while the water rises', before: 'The reservoir is full. The wall is cracking.', place: 'Meridian Dam', duration: 1200, speed: 4, mood: 'dusk', wipe: 'flood' },
  { key: 'blackout', title: 'Lights out', line: 'The substation explodes. The hospital has less than four minutes of fuel.', goal: 'Restore power before the generators stop', before: 'The east side is lit for a few more seconds.', place: 'Millrace Substation', duration: 500, speed: 2, mood: 'night', wipe: 'dark' },
  { key: 'sandbox', title: 'Your disaster', line: 'A quiet city with every crew ready at its station. Click anything to break it.', goal: 'Break something and watch who comes', before: 'All crews are ready at their stations. Click a building, a road or a bridge.', place: 'Meridian', duration: 1800, speed: 2, mood: 'dusk', wipe: 'dark' },
];
export const storyOf = (k?: string) => STORIES.find(s => s.key === (k ?? 'dam')) ?? STORIES[2];
/** Name saved with a finished run. */
export const runName = (k?: string) => !k || k === 'dam' ? 'Dam-break cascade' : storyOf(k).title;
