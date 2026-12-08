import { expect, it } from 'vitest';
import * as attested from './index.js';

it('exports only the public runtime names', () => {
  expect(Object.keys(attested).toSorted()).toEqual(
    ['BANNED_PHRASES', 'listLookalikeReadings', 'verify', 'verifyFields'].toSorted(),
  );
});
