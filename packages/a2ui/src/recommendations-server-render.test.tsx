import { renderToString } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { ComponentModel, type ComponentModel as ComponentModelType } from '@a2ui/web_core/v0_9';
import { useWrittenProperties } from './recommendations-component.js';

function WrittenPropertiesProbe({ model }: { model: ComponentModelType }) {
  const properties = useWrittenProperties(model);
  return <output data-sku={String(properties['currentSku'] ?? '')} />;
}

describe('server rendering of useWrittenProperties', () => {
  it('reads ComponentModel properties during renderToString with no DOM globals', () => {
    expect(typeof window).toBe('undefined');

    const model = new ComponentModel('recommendations', 'RudraRecommendations', {
      currentSku: 'A-1',
    });

    const html = renderToString(<WrittenPropertiesProbe model={model} />);
    expect(html).toBe('<output data-sku="A-1"></output>');
  });
});
