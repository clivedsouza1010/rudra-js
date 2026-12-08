import { expect, it } from 'vitest';
import * as core from './index.js';

it('exports only the public runtime names', () => {
  expect(Object.keys(core).toSorted()).toEqual(
    [
      'BANNER_TONES',
      'EMPHASIS',
      'FIELD_LIMITS',
      'RECOMMENDATION_BASES',
      'SPEC_VERSION',
      'TONES',
      'blockSchema',
      'bundleSchema',
      'createComponentGenerator',
      'createFixedSpecProvider',
      'createMemorySpecCache',
      'createNullSpecCache',
      'generatedSpecSchema',
      'interactionSchema',
      'parseComponentSpec',
      'parseTrackingInput',
      'productReferenceSchema',
      'productSchema',
      'purchaseSignalSchema',
      'renderContextSchema',
      'safeParseGeneratedSpec',
      'safeParseTrackingInput',
      'skuSignalSchema',
      'trackingInputSchema',
      'trackingSignalsSchema',
      'viewSignalSchema',
    ].toSorted(),
  );
});
