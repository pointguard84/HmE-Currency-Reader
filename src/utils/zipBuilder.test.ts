import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import zlib from 'zlib';
import { createRequire } from 'node:module';
import { crc32, createZipBuffer } from './zipBuilder';

const require = createRequire(import.meta.url);

describe('zipBuilder', () => {
  it('computes standard IEEE CRC-32 checksum', () => {
    // Standard CRC-32 test vector for "123456789" is 0xCBF43926
    assert.equal(crc32(Buffer.from('123456789', 'utf8')), 0xcbf43926);
  });

  it('produces valid PKZIP headers with directory records and round-trips deflated entries cleanly', () => {
    const sampleText = 'ExileLens PoE2 Overlay '.repeat(40);
    const zip = createZipBuffer([
      { name: 'ExileLens-PoE2/README.md', content: sampleText },
      { name: 'ExileLens-PoE2/src/config.default.json', content: JSON.stringify({ branch: 'main' }) },
    ]);

    // Check local file header signature PK\x03\x04
    assert.equal(zip.readUInt32LE(0), 0x04034b50);
    // Check End of Central Directory signature PK\x05\x06 at the end (no comment)
    const eocdOffset = zip.length - 22;
    assert.equal(zip.readUInt32LE(eocdOffset), 0x06054b50);
    // 2 directory entries (ExileLens-PoE2/, ExileLens-PoE2/src/) + 2 files = 4 entries
    assert.equal(zip.readUInt16LE(eocdOffset + 10), 4);

    // First entry is the parent directory record "ExileLens-PoE2/"
    const dirNameLen = zip.readUInt16LE(26);
    assert.equal(zip.subarray(30, 30 + dirNameLen).toString('utf8'), 'ExileLens-PoE2/');

    // Second entry is README.md
    const secondOffset = 30 + dirNameLen;
    assert.equal(zip.readUInt32LE(secondOffset), 0x04034b50);
    const method = zip.readUInt16LE(secondOffset + 8);
    const compressedSize = zip.readUInt32LE(secondOffset + 18);
    const nameLen = zip.readUInt16LE(secondOffset + 26);
    assert.equal(
      zip.subarray(secondOffset + 30, secondOffset + 30 + nameLen).toString('utf8'),
      'ExileLens-PoE2/README.md'
    );
    const dataStart = secondOffset + 30 + nameLen;
    const rawPayload = zip.subarray(dataStart, dataStart + compressedSize);
    const unpacked = method === 8 ? zlib.inflateRawSync(rawPayload) : rawPayload;
    assert.equal(unpacked.toString('utf8'), sampleText);
  });

  it('rejects path traversal entries', () => {
    assert.throws(() => createZipBuffer([{ name: '../secret.txt', content: 'nope' }]));
  });
});

describe('desktop poeNinja standalone client', () => {
  it('selects active challenge league and parses official assets.poe.ninja icon URLs', () => {
    const poeNinja = require('../../desktop/src/poeNinja.cjs') as {
      selectActiveLeague: (leagues: Array<{ name: string; displayName: string; isStandard: boolean }>) => string;
      sanitizeIconUrl: (url?: string) => string | undefined;
      parseOverview: (
        payload: unknown,
        category: string,
        fallbackDivineRate: number
      ) => { divineToChaos: number; entries: Array<{ name: string; chaosValue: number; iconUrl?: string }> };
    };

    const active = poeNinja.selectActiveLeague([
      { name: 'Standard', displayName: 'Standard', isStandard: true },
      { name: 'Conquerors of Wraeclast', displayName: 'Conquerors of Wraeclast', isStandard: false },
    ]);
    assert.equal(active, 'Conquerors of Wraeclast');

    assert.equal(
      poeNinja.sanitizeIconUrl('/poe2/items/currency/divine.webp'),
      'https://assets.poe.ninja/poe2/items/currency/divine.webp'
    );
    assert.equal(poeNinja.sanitizeIconUrl('https://evil.example.com/x.png'), undefined);

    const parsed = poeNinja.parseOverview(
      {
        core: { primary: 'divine', rates: { chaos: 25 } },
        items: [{ id: 'divine', name: 'Divine Orb', image: '/poe2/items/currency/divine.webp' }],
        lines: [{ id: 'divine', primaryValue: 1 }],
      },
      'Currency',
      1
    );

    assert.equal(parsed.divineToChaos, 25);
    assert.equal(parsed.entries.length, 1);
    assert.equal(parsed.entries[0].chaosValue, 25);
    assert.equal(parsed.entries[0].iconUrl, 'https://assets.poe.ninja/poe2/items/currency/divine.webp');
  });
});
