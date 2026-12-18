import { describe, expect, it } from 'vitest';
import { BoundedMap } from '../src/modules/shared/bounded-map';

describe('BoundedMap', () => {
  it('drops the oldest entries', () => {
    const map = new BoundedMap<string, number>(2);
    map.set('a', 1).set('b', 2).set('a', 3).set('c', 4);
    expect(Array.from(map.keys())).toEqual(['a', 'c']);
  });
});
