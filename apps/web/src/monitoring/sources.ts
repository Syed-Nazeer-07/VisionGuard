import type { Road } from '../pipeline/tracker/roadPlane';

/** Official agency catalog records, not scraped/private/YouTube streams. */
export const IOWA_CATALOG = 'https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5';
export const IOWA_TERMS = 'https://iowadot.gov/policies-statements/terms-use';
export type MonitorSource = { id: string; name: string; location: string; provider: 'Iowa DOT'; url: string; catalog: string; road: Road };
// The last four numbers are the camera's road: horizon, depth, camera height and
// how tall cars look (see Road). They were fitted on 2 January 2027, so that the
// lane dashes, 12.2 m apart, and recorded cars come out at their real size. Away
// from the dashes a speed can be off by a quarter, so it is rounded to 5 km/h.
const ia = (id: string, name: string, location: string, stream: string,
  horizonY: number, depth: number, cameraHeight: number, carHeight: number): MonitorSource => ({
  id, name, location, provider: 'Iowa DOT', url: 'https://video.iowadot.gov/hls/' + stream + '/playlist.m3u8', catalog: IOWA_CATALOG,
  road: { vanishX: .5, horizonY, depth, cameraHeight, carHeight, step: 5 }
});
// City intersections in the low-bandwidth versions (480x270). Four of these
// keep pace from far away; four full HD streams from this server do not.
export const MONITOR_SOURCES: readonly MonitorSource[] = [
  ia('dqtv26', 'Locust St at Locust Connector', 'Dubuque, IA', 'cedarrapids/dqtv26lb', -.067, 28.9, 6.51, 1.9),
  ia('cbtv70', 'Nebraska Ave at 35th St', 'Council Bluffs, IA', 'councilbluffs/cbtv70lb', -.175, 21.2, 13.49, 2.5),
  ia('sctv21', 'S Lewis Blvd at Singing Hills Blvd', 'Sioux City, IA', 'siouxcity/sctv21lb', .066, 23.2, 17.35, 3.25),
  ia('sctv20', 'Gordon Dr at Virginia St', 'Sioux City, IA', 'siouxcity/sctv20lb', .237, 8.9, 5.5, 2),
];
// Reserves replace a camera that fails. The HD ones are sharper and need a
// fast route to the server, so they are for watching one at a time.
export const MONITOR_CATALOG: readonly MonitorSource[] = [
  ...MONITOR_SOURCES,
  ia('sctv24', 'Nebraska St at Gordon Dr', 'Sioux City, IA', 'siouxcity/sctv24lb', .138, 17.3, 12.16, 2.4),
  ia('sctv42', 'Gordon Dr at Court St', 'Sioux City, IA', 'siouxcity/sctv42lb', -.053, 27.6, 6.75, 2),
  ia('wltv202c', 'E 1st St at Franklin St (HD)', 'Waterloo, IA', 'waterloo/wltv202clb', -.1, 18.2, 7.99, 2.25),
  ia('wltv208c', 'E Mullan Ave at Almond St (HD)', 'Waterloo, IA', 'waterloo/wltv208clb', -.073, 14.8, 6.48, 2),
];
export function availableMonitorSources(selected: readonly MonitorSource[], slot: number) {
  return MONITOR_CATALOG.filter(source => !selected.some((current, i) => i !== slot && current.id === source.id));
}
