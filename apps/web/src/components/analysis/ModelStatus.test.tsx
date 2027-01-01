import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { ModelStatus } from './ModelStatus';

const MB = 1024 * 1024;

describe('model status', () => {
  it('reports how much of the model has downloaded', () => {
    const html = renderToStaticMarkup(<ModelStatus stage="downloading" cached={false} cpu={false}
      progress={{ receivedBytes: 9 * MB, totalBytes: 36 * MB }}/>);
    expect(html).toContain('Downloading detection model');
    expect(html).toContain('25% of 36 MB');
  });

  it('names a saved model and the start-up step without a percentage', () => {
    const saved = renderToStaticMarkup(<ModelStatus stage="downloading" cached cpu={false} progress={null}/>);
    const starting = renderToStaticMarkup(<ModelStatus stage="initializing" cached={false} cpu progress={null}/>);
    expect(saved).toContain('Loading saved model');
    expect(starting).toContain('Starting detector on CPU');
    expect(saved + starting).not.toContain('%');
  });
});
