/** Official agency catalog records, not scraped/private/YouTube streams. */
export const IOWA_CATALOG = 'https://www.arcgis.com/home/item.html?id=c4063f200a7b4da5826e2ac86c677cf5';
export const IOWA_TERMS = 'https://iowadot.gov/policies-statements/terms-use';
export const IOWA_ADVISORY = 'https://iowadot.gov/news/2026-05-28/media-advisory-iowa-dot-updates-traffic-camera-video-system-data-feed-usersdevelopers';
export const CALTRANS_CATALOG = 'https://cwwp2.dot.ca.gov/documentation/cctv/cctv.htm';
export const CALTRANS_TERMS = 'https://dot.ca.gov/conditions-of-use';
export type MonitorSource = {
  id: string; name: string; location: string; provider: 'Iowa DOT' | 'Caltrans'; hd: boolean; url: string; catalog: string;
  /** How many video pieces behind live the player stays, to ride out slow ones. */
  behind: number;
};
const ia = (id: string, name: string, location: string, stream: string, hd = false): MonitorSource => ({
  id, name, location, hd, behind: 4, provider: 'Iowa DOT', url: 'https://video.iowadot.gov/hls/' + stream + '/playlist.m3u8', catalog: IOWA_CATALOG
});
// Caltrans lists only three pieces of about ten seconds, so two is the most to hold back.
const ca = (id: string, name: string, location: string, stream: string): MonitorSource => ({
  id, name, location, hd: true, behind: 2, provider: 'Caltrans', url: 'https://wzmedia.dot.ca.gov/' + stream + '.stream/playlist.m3u8', catalog: CALTRANS_CATALOG
});
// HD freeway views with steady traffic. The rest replace a camera that goes offline.
export const MONITOR_SOURCES: readonly MonitorSource[] = [
  ca('ca-80-fremont', 'I-80 at Fremont St', 'San Francisco, CA', 'D4/W80_at_Fremont_St_Ofr'),
  ca('ca-405-213th', 'I-405 at 213th St', 'Carson, CA', 'D7/CCTV-337'),
  ca('ca-5-empire', 'I-5 at Empire Ave', 'Burbank, CA', 'D7/CCTV-41'),
  ca('ca-280-saratoga', 'I-280 at Saratoga Ave', 'San Jose, CA', 'D4/S280_at_Saratoga_Av_OR'),
];
export const MONITOR_CATALOG: readonly MonitorSource[] = [
  ...MONITOR_SOURCES,
  ia('wltv202c', 'E 1st St at Franklin St', 'Waterloo, IA', 'waterloo/wltv202clb', true),
  ia('wltv203c', 'W Mullan Ave at Commercial St', 'Waterloo, IA', 'waterloo/wltv203clb', true),
  ia('wltv208c', 'E Mullan Ave at Almond St', 'Waterloo, IA', 'waterloo/wltv208clb', true),
  ia('wltv205c', 'W Mullan Ave at Franklin St', 'Waterloo, IA', 'waterloo/wltv205clb', true),
  ia('wltv200c', 'E 1st St at Lafayette St', 'Waterloo, IA', 'waterloo/wltv200clb', true),
  ia('sctv42', 'Gordon Dr at Court St', 'Sioux City, IA', 'siouxcity/sctv42lb'),
];
export function availableMonitorSources(selected: readonly MonitorSource[], slot: number) {
  return MONITOR_CATALOG.filter(source => !selected.some((current, i) => i !== slot && current.id === source.id));
}
