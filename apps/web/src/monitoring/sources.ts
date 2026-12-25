/** Official agency catalog records, not scraped/private/YouTube streams. */
export const DELDOT_CATALOG = 'https://tmc.deldot.gov/json/videocamera.json';
export type MonitorSource = { id: string; name: string; location: string; provider: 'DelDOT'; url: string; catalog: string };
const de = (id: string, name: string, location: string): MonitorSource => ({
  id, name, location, provider: 'DelDOT', url: 'https://video.deldot.gov/live/' + id + '.stream/playlist.m3u8', catalog: DELDOT_CATALOG
});
// Local roads and city streets: light traffic, close enough to follow each
// vehicle. The reserves replace a camera that goes offline.
export const MONITOR_SOURCES: readonly MonitorSource[] = [
  de('NCAM045', 'DE 2 at Harmony Road', 'Newark, DE'),
  de('NCAM197', 'Lancaster Avenue at Jackson Street', 'Wilmington, DE'),
  de('NCAM141', 'US 301 at Levels Road', 'Middletown, DE'),
  de('NCAM017', 'US 40 at DE 896', 'Glasgow, DE'),
];
export const MONITOR_CATALOG: readonly MonitorSource[] = [
  ...MONITOR_SOURCES,
  de('NCAM204', 'Lancaster Avenue at Lincoln Street', 'Wilmington, DE'),
  de('NCAM222', 'Pennsylvania Avenue at Greenhill Avenue', 'Wilmington, DE'),
  de('NCAM072', 'DE 4 at DE 2', 'Newark, DE'),
  de('NCAM015', 'DE 7 at DE 72', 'New Castle County, DE'),
];
export function availableMonitorSources(selected: readonly MonitorSource[], slot: number) {
  return MONITOR_CATALOG.filter(source => !selected.some((current, i) => i !== slot && current.id === source.id));
}
