/** Official agency catalog records, not scraped/private/YouTube streams. */
export const DELDOT_CATALOG = 'https://tmc.deldot.gov/json/videocamera.json';
export type MonitorSource = { id: string; name: string; location: string; provider: 'DelDOT'; url: string; catalog: string };
const de = (id: string, name: string, location: string): MonitorSource => ({
  id, name, location, provider: 'DelDOT', url: 'https://video.deldot.gov/live/' + id + '.stream/playlist.m3u8', catalog: DELDOT_CATALOG
});
// Busy highway views whose server sends video comfortably faster than it plays.
// The reserves replace a camera that goes offline.
export const MONITOR_SOURCES: readonly MonitorSource[] = [
  de('NCAM008', 'I-95 south of DE 141', 'Newport, DE'),
  de('NCAM313', 'I-95 north, before DE 1', 'Newark, DE'),
  de('NCAM054', 'I-495 at 12th Street', 'Wilmington, DE'),
  de('NCAM216', 'I-95 at the 4th Street overpass', 'Wilmington, DE'),
];
export const MONITOR_CATALOG: readonly MonitorSource[] = [
  ...MONITOR_SOURCES,
  de('NCAM006', 'I-95 at DE 273', 'Christiana, DE'),
  de('NCAM059', 'I-95 at US 202', 'Wilmington, DE'),
  de('NCAM314', 'I-95 north of Churchmans Road', 'Christiana, DE'),
  de('NCAM067', 'I-495 at Yale Avenue', 'Claymont, DE'),
];
export function availableMonitorSources(selected: readonly MonitorSource[], slot: number) {
  return MONITOR_CATALOG.filter(source => !selected.some((current, i) => i !== slot && current.id === source.id));
}
