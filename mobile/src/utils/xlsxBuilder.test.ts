import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildXlsxWorkbook,
  columnIndexToLetter,
  crc32,
  sanitizeSheetName,
} from './xlsxBuilder.ts';
import { buildStatementXlsxSheets } from './statementFormatter.ts';

function parseZipEntries(zipBytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(zipBytes.buffer, zipBytes.byteOffset, zipBytes.byteLength);
  const decoder = new TextDecoder('utf-8');

  // Verify EOCD at end
  const eocdOffset = zipBytes.length - 22;
  assert.equal(view.getUint32(eocdOffset, true), 0x06054b50, 'Missing ZIP EOCD signature');
  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const cdOffset = view.getUint32(eocdOffset + 16, true);

  const entries = new Map<string, Uint8Array>();
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i += 1) {
    assert.equal(view.getUint32(cursor, true), 0x02014b50, 'Invalid Central Directory signature');
    const compressionMethod = view.getUint16(cursor + 10, true);
    assert.equal(compressionMethod, 0, 'Expected STORE method 0');
    const expectedCrc = view.getUint32(cursor + 16, true);
    const size = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    const name = decoder.decode(zipBytes.slice(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    assert.equal(view.getUint32(localOffset, true), 0x04034b50, `Invalid local header for ${name}`);
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = zipBytes.slice(dataStart, dataStart + size);

    assert.equal(crc32(data), expectedCrc, `CRC mismatch for ${name}`);
    entries.set(name, data);
  }
  return entries;
}

describe('xlsxBuilder OOXML Workbook Unit Tests', () => {
  it('converts column indices and sanitizes Excel sheet names safely', () => {
    assert.equal(columnIndexToLetter(0), 'A');
    assert.equal(columnIndexToLetter(25), 'Z');
    assert.equal(columnIndexToLetter(26), 'AA');

    const used = new Set<string>();
    assert.equal(sanitizeSheetName('Summary: [2026]/Q1?', used), 'Summary 2026 Q1');
    assert.equal(sanitizeSheetName('Summary: [2026]/Q1?', used), 'Summary 2026 Q1 (2)');
    assert.ok(sanitizeSheetName('A Very Long Worksheet Title Exceeding Limit', used).length <= 31);
  });

  it('produces valid CRC-verified .xlsx ZIP structure with multi-sheet FairShare statement tabs', () => {
    const sheets = buildStatementXlsxSheets({
      group: { name: 'Goa & Gokarna <Trip>\u0007', type: 'Trip', currency: 'INR' },
      members: [
        { user_id: 'u1', full_name: 'Alice' },
        { user_id: 'u2', full_name: 'Bob' },
      ],
      expenses: [
        {
          id: 'e1',
          title: 'Shack Dinner & Drinks',
          amount: 1800,
          category: 'Food',
          paid_by: 'u1',
          location_name: 'Palolem Beach',
          created_at: '2026-11-25T20:00:00Z',
        },
      ],
      settlements: [
        {
          id: 's1',
          from_user_id: 'u2',
          to_user_id: 'u1',
          from_name: 'Bob',
          to_name: 'Alice',
          amount: 500,
          note: 'UPI Advance',
          created_at: '2026-11-26T10:00:00Z',
        },
      ],
      balances: [
        { user_id: 'u1', full_name: 'Alice', total_paid: 1800, total_owed: 900, net_balance: 400 },
        { user_id: 'u2', full_name: 'Bob', total_paid: 0, total_owed: 900, net_balance: -400 },
      ],
      familyBalances: [
        {
          entity_id: 'family:f1',
          is_family: true,
          family_id: 'f1',
          head_user_id: 'u2',
          name: 'Bob Family',
          total_paid: 0,
          total_owed: 900,
          net_balance: -400,
          members: [{ user_id: 'u2', name: 'Bob', net_balance: -400 }],
        },
        {
          entity_id: 'user:u1',
          is_family: false,
          name: 'Alice',
          total_paid: 1800,
          total_owed: 900,
          net_balance: 400,
          members: [{ user_id: 'u1', name: 'Alice', net_balance: 400 }],
        },
      ],
      familySimplifiedDebts: [
        {
          from_entity_id: 'family:f1',
          to_entity_id: 'user:u1',
          from_is_family: true,
          to_is_family: false,
          from_name: 'Bob Family',
          to_name: 'Alice',
          amount: 400,
          from_members: [{ user_id: 'u2', name: 'Bob', net_balance: -400, contribution_amount: 400 }],
        },
      ],
      options: { groupByFamily: true, simplifyDebts: true },
    });

    const xlsx = buildXlsxWorkbook(sheets);
    const files = parseZipEntries(xlsx);

    for (const required of [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/workbook.xml',
      'xl/_rels/workbook.xml.rels',
      'xl/styles.xml',
      'xl/sharedStrings.xml',
      'xl/worksheets/sheet1.xml',
      'xl/worksheets/sheet2.xml',
      'xl/worksheets/sheet3.xml',
    ]) {
      assert.ok(files.has(required), `Missing required OOXML part: ${required}`);
    }

    const decoder = new TextDecoder('utf-8');
    const workbookXml = decoder.decode(files.get('xl/workbook.xml'));
    const sstXml = decoder.decode(files.get('xl/sharedStrings.xml'));
    const sheet2Xml = decoder.decode(files.get('xl/worksheets/sheet2.xml'));
    const sheet3Xml = decoder.decode(files.get('xl/worksheets/sheet3.xml'));

    assert.ok(workbookXml.includes('Summary &amp; Balances'));
    assert.ok(workbookXml.includes('Expenses'));
    assert.ok(workbookXml.includes('Settlements'));

    // Illegal control char \u0007 must be stripped and XML entities escaped
    assert.ok(!sstXml.includes('\u0007'));
    assert.ok(sstXml.includes('Goa &amp; Gokarna &lt;Trip&gt;'));
    assert.ok(sstXml.includes('Palolem Beach'));
    assert.ok(sstXml.includes('Bob Family'));
    assert.ok(sstXml.includes('Grouped by Family'));
    assert.ok(sheet2Xml.includes('<f>SUM(G3:G3)</f>'));
    assert.ok(sheet3Xml.includes('<f>SUM(G3:G3)</f>'));
  });
});
