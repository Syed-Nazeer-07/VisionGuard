import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import RealtimeAnalyze from './RealtimeAnalyze';

describe('public demo', () => {
  const render = (demo: boolean) => renderToStaticMarkup(
    <MemoryRouter initialEntries={[demo ? '/demo' : '/app/analyze']}>
      <RealtimeAnalyze demo={demo}/>
    </MemoryRouter>
  );

  it('offers only the sample and nothing that saves or opens a source', () => {
    const html = render(true);
    expect(html).toContain('Nothing is saved');
    expect(html).not.toContain('Upload a traffic video');
  });

  it('offers an upload and the other sources in the signed-in workspace', () => {
    const html = render(false);
    expect(html).not.toContain('Nothing is saved');
    expect(html).toContain('Upload a traffic video');
    for (const source of ['Sample clip', 'Camera', 'Browser tab']) expect(html).toContain(source + '</button>');
  });
});
