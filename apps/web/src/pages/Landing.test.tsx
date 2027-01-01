import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { Landing } from './Landing';

const renderLanding = () => renderToStaticMarkup(
  <MemoryRouter><Landing /></MemoryRouter>
);

describe('VisionGuard public landing experience', () => {
  it('keeps entry points and all internal navigation anchored to real sections', () => {
    const html = renderLanding();
    expect(html).toContain('href="/login"');
    expect(html).toContain('href="/register"');
    expect(html).toContain('href="#platform"');
    expect(html).toContain('id="platform"');
    expect(html).toContain('href="#capabilities"');
    expect(html).toContain('id="capabilities"');
    expect(html).toContain('href="#workflow"');
    expect(html).toContain('id="workflow"');
  });

  it('shows the real sample clip with recorded detections, and the analysis features', () => {
    const html = renderLanding();
    expect(html).toContain('src="/imagery/motorway-sample.mp4"');
    expect(html).toContain('Recorded in VisionGuard.');
    expect(html).toContain('Kathinka Engels, CC BY 4.0');
    expect(html).not.toContain('/traffic_flow_analysis.jpg');
    expect(html).not.toContain('vgn-stage-image');
    expect(html).toContain('Vehicle detection');
    expect(html).toContain('Movement tracking');
    expect(html).toContain('Structured findings');
    expect(html).toContain('vgn-feature-strip');
    expect(html).not.toContain('vgn-stage-tab');
  });

  it('never displays a fake live dashboard or fabricated metrics', () => {
    const html = renderLanding();
    expect(html.match(/<video/g)).toHaveLength(1);
    expect(html).toContain('Camera pictures: Iowa DOT, CC BY 4.0.');
    expect(html).not.toContain('car-detection.mp4');
    expect(html).not.toContain('platform_preview.png');
    expect(html).not.toContain('fps');
  });

  it('explains the supported video sources without fake product metrics', () => {
    const html = renderLanding();
    expect(html).toContain('Recorded video');
    expect(html).toContain('Live camera');
    expect(html).toContain('Browser tab');
    expect(html).toContain('vgn-source-grid');
  });

  it('includes real reporting, browser architecture and accessible FAQ chapters', () => {
    const html = renderLanding();
    expect(html).toContain('id="records"');
    expect(html).toContain('id="technology"');
    expect(html).toContain('id="answers"');
    expect(html).toContain('YOLO11s');
    expect(html).toContain('PDF or CSV');
    expect(html).toContain('<details>');
    expect(html).toContain('worked out from lane markings and the size of cars, which is not verified');
  });

  it('states speed, storage and human-review limitations rather than overstating accuracy', () => {
    const html = renderLanding();
    expect(html).toContain('Review flagged observations');
    expect(html).toContain('Cloud video backup requires explicit upload');
  });

  it('shows the same current logo and keeps the footer compact', () => {
    const html = renderLanding();
    expect(html.split('src="/brand-mark.svg?v=20261111"').length - 1).toBe(2);
    expect(html).toContain('vgn-footer');
    expect(html).not.toContain('vgn-footer-wordmark');
  });
});
