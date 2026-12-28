/** Official agency catalog records, not scraped/private/YouTube streams. */
export const IOWA_CATALOG = 'https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5';
export const IOWA_TERMS = 'https://iowadot.gov/policies-statements/terms-use';
export type MonitorSource = { id: string; name: string; location: string; provider: 'Iowa DOT'; url: string; catalog: string };
const ia = (id: string, name: string, location: string, stream: string): MonitorSource => ({
  id, name, location, provider: 'Iowa DOT', url: 'https://video.iowadot.gov/hls/' + stream + '/playlist.m3u8', catalog: IOWA_CATALOG
});
// City intersections in the low-bandwidth versions (480x270). Four of these
// keep pace from far away; four full HD streams from this server do not.
export const MONITOR_SOURCES: readonly MonitorSource[] = [
  ia('dqtv26', 'Locust St at Locust Connector', 'Dubuque, IA', 'cedarrapids/dqtv26lb'),
  ia('cbtv70', 'Nebraska Ave at 35th St', 'Council Bluffs, IA', 'councilbluffs/cbtv70lb'),
  ia('sctv21', 'S Lewis Blvd at Singing Hills Blvd', 'Sioux City, IA', 'siouxcity/sctv21lb'),
  ia('sctv20', 'Gordon Dr at Virginia St', 'Sioux City, IA', 'siouxcity/sctv20lb'),
];
// Reserves replace a camera that fails. The HD ones are sharper and need a
// fast route to the server, so they are for watching one at a time.
export const MONITOR_CATALOG: readonly MonitorSource[] = [
  ...MONITOR_SOURCES,
  ia('sctv24', 'Nebraska St at Gordon Dr', 'Sioux City, IA', 'siouxcity/sctv24lb'),
  ia('sctv42', 'Gordon Dr at Court St', 'Sioux City, IA', 'siouxcity/sctv42lb'),
  ia('wltv202c', 'E 1st St at Franklin St (HD)', 'Waterloo, IA', 'waterloo/wltv202clb'),
  ia('wltv208c', 'E Mullan Ave at Almond St (HD)', 'Waterloo, IA', 'waterloo/wltv208clb'),
];
export function availableMonitorSources(selected: readonly MonitorSource[], slot: number) {
  return MONITOR_CATALOG.filter(source => !selected.some((current, i) => i !== slot && current.id === source.id));
}
