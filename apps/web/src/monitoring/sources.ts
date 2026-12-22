/** Official Caltrans CWWP2 catalog records. No YouTube extraction or private cameras. */
export const CALTRANS_TERMS = 'https://dot.ca.gov/conditions-of-use';
export const CALTRANS_POLICY = 'https://cwwp2.dot.ca.gov/closed-circuit-television-cameras.html';
export type MonitorSource = { id: string; name: string; location: string; url: string; catalog: string };
const source = (id: string, name: string, location: string, stream: string): MonitorSource => ({
  id, name, location, url: 'https://wzmedia.dot.ca.gov/' + stream + '/playlist.m3u8',
  catalog: 'https://cwwp2.dot.ca.gov/data/d' + id + '/cctv/cctvStatusD' + id.padStart(2, '0') + '.json'
});
export const MONITOR_SOURCES = [
  source('3', 'I-5 at Pocket Road', 'Sacramento, CA', 'D3/5_Pocket_Rd_OC_SAC5_SB.stream'),
  source('7', 'I-110 at Avenue 26', 'Cypress Park, CA', 'D7/CCTV-196.stream'),
  source('10', 'I-5 north of Lathrop Road', 'Lathrop, CA', 'D10/SJ_SB5_NO_LathropRd.stream'),
  source('8', 'I-10 at LA County Line', 'Montclair, CA', 'D8/LB-8_10_1.stream'),
] as const;
