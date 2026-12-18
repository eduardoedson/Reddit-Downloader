// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { crc32, createZip, uniqueNames } from '../src/modules/shared/zip';

describe('zip', () => {
  it('computes the standard CRC-32', () => {
    expect(crc32(new TextEncoder().encode('123456789'))).toBe(0xcbf43926);
  });

  it('makes names unique', () => {
    expect(uniqueNames(['a.jpg', 'A.jpg', 'b', 'b'])).toEqual(['a.jpg', 'A (2).jpg', 'b', 'b (2)']);
  });

  it('writes a valid stored archive', async () => {
    const data = new TextEncoder().encode('hello');
    const blob = createZip([{ name: 'h.txt', data, date: new Date(2024, 0, 1) }]);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    const view = new DataView(bytes.buffer);
    expect(view.getUint32(0, true)).toBe(0x04034b50);
    expect(new TextDecoder().decode(bytes.slice(30, 35))).toBe('h.txt');
    expect(new TextDecoder().decode(bytes.slice(35, 40))).toBe('hello');
    const end = bytes.length - 22;
    expect(view.getUint32(end, true)).toBe(0x06054b50);
    expect(view.getUint16(end + 10, true)).toBe(1);
    expect(view.getUint32(end + 16, true)).toBe(40); // central directory offset
  });
});
