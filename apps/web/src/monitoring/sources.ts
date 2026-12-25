/** Official agency catalog records, not scraped/private/YouTube streams. */
export const IOWA_CATALOG = 'https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5';
export const IOWA_TERMS = 'https://iowadot.gov/policies-statements/terms-use';
export const IOWA_ADVISORY = 'https://iowadot.gov/news/2026-05-28/media-advisory-iowa-dot-updates-traffic-camera-video-system-data-feed-usersdevelopers';
export type MonitorSource = { id: string; name: string; location: string; provider: 'Iowa DOT'; hd: boolean; url: string; catalog: string };
const ia = (id: string, name: string, location: string, stream: string, hd = false): MonitorSource => ({
  id, name, location, hd, provider: 'Iowa DOT', url: 'https://video.iowadot.gov/hls/' + stream + '/playlist.m3u8', catalog: IOWA_CATALOG
});
// Full HD city intersections with light, slow traffic and vehicles large enough
// to follow. The reserves replace a camera that goes offline.
export const MONITOR_SOURCES: readonly MonitorSource[] = [
  ia('wltv202c', 'E 1st St at Franklin St', 'Waterloo, IA', 'waterloo/wltv202clb', true),
  ia('wltv203c', 'W Mullan Ave at Commercial St', 'Waterloo, IA', 'waterloo/wltv203clb', true),
  ia('wltv208c', 'E Mullan Ave at Almond St', 'Waterloo, IA', 'waterloo/wltv208clb', true),
  ia('wltv205c', 'W Mullan Ave at Franklin St', 'Waterloo, IA', 'waterloo/wltv205clb', true),
];
export const MONITOR_CATALOG: readonly MonitorSource[] = [
  ...MONITOR_SOURCES,
  ia('wltv200c', 'E 1st St at Lafayette St', 'Waterloo, IA', 'waterloo/wltv200clb', true),
  ia('sctv42', 'Gordon Dr at Court St', 'Sioux City, IA', 'siouxcity/sctv42lb'),
];
export function availableMonitorSources(selected: readonly MonitorSource[], slot: number) {
  return MONITOR_CATALOG.filter(source => !selected.some((current, i) => i !== slot && current.id === source.id));
}
