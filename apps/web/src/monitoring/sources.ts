/** Official agency catalog records, not scraped/private/YouTube streams. */
export const CALTRANS_TERMS = 'https://dot.ca.gov/conditions-of-use';
export const CALTRANS_POLICY = 'https://cwwp2.dot.ca.gov/closed-circuit-television-cameras.html';
export const IOWA_CATALOG = 'https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5';
export const IOWA_TERMS = 'https://iowadot.gov/policies-statements/terms-use';
export const IOWA_ADVISORY = 'https://iowadot.gov/news/2026-05-28/media-advisory-iowa-dot-updates-traffic-camera-video-system-data-feed-usersdevelopers';
export type MonitorSource = { id: string; name: string; location: string; provider: 'Caltrans' | 'Iowa DOT'; url: string; catalog: string };
const ca = (id: string, name: string, location: string, stream: string, district = 12): MonitorSource => ({
  id, name, location, provider: 'Caltrans', url: 'https://wzmedia.dot.ca.gov/D' + district + '/' + stream + '.stream/playlist.m3u8',
  catalog: 'https://cwwp2.dot.ca.gov/data/d' + district + '/cctv/cctvStatusD' + String(district).padStart(2, '0') + '.json'
});
const ia = (id: string, name: string, location: string, stream: string): MonitorSource => ({
  id, name, location, provider: 'Iowa DOT', url: 'https://video.iowadot.gov/hls/' + stream + '/playlist.m3u8', catalog: IOWA_CATALOG
});
export const MONITOR_SOURCES: readonly MonitorSource[] = [
  ca('ca11', 'I-5 south of I-8', 'San Diego, CA', 'C008_NB_5_JSO_Rte_8', 11),
  ca('ca22', 'SR-22 at Fairview', 'Garden Grove, CA', 'EB22GARDENGROVEBLVD'),
  ca('ca55', 'SR-55 at Del Mar Avenue', 'Costa Mesa, CA', 'SB55DELMAR'),
  ca('ca5', 'I-5 at Broadway', 'Santa Ana, CA', 'SB5Broadway'),
];
export const MONITOR_CATALOG: readonly MonitorSource[] = [
  ...MONITOR_SOURCES,
  ca('ca57', 'SR-57 at Ball Road', 'Anaheim, CA', 'NB57Ball'),
  ia('ia114', 'I-235 at 5th Avenue', 'Des Moines, IA', 'ankeny/dmtv114lb'),
  ia('ia12', 'I-380 at H Avenue', 'Cedar Rapids, IA', 'cedarrapids/crtv12lb'),
  ia('ia19', 'I-35/80 at Hickman Road', 'Des Moines, IA', 'ankeny/dmtv019lb'),
  ia('ia120', 'I-80 at 60th Street', 'Des Moines, IA', 'ankeny/dmtv120lb'),
  ia('ia012', 'I-235 west of downtown', 'Des Moines, IA', 'ankeny/dmtv012lb'),
];
export function availableMonitorSources(selected: readonly MonitorSource[], slot: number) {
  return MONITOR_CATALOG.filter(source => !selected.some((current, i) => i !== slot && current.id === source.id));
}
