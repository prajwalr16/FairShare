export type XlsxStyleId =
  | 0 // Default
  | 1 // Banner header
  | 2 // Section header
  | 3 // Table column header
  | 4 // Bordered text
  | 5 // Bordered decimal number (0.00)
  | 6 // Positive green decimal
  | 7 // Negative red decimal
  | 8 // Bold subtle label
  | 9; // Integer count

export interface XlsxCellInput {
  value: string | number | null | undefined;
  style?: XlsxStyleId;
  formula?: string;
}

export interface XlsxSheetInput {
  name: string;
  rows: Array<Array<string | number | XlsxCellInput>>;
  merges?: Array<{ sCol: number; sRow: number; eCol: number; eRow: number }>;
}

const utf8Encoder = new TextEncoder();

// Standard IEEE 802.3 CRC-32 lookup table for PKZIP archives
const CRC32_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i += 1) {
    let c = i;
    for (let k = 0; k < 8; k += 1) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export function stripInvalidXmlChars(text: string): string {
  // Remove XML 1.0 disallowed control chars to prevent Excel "unreadable content" errors
  let cleaned = '';
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd)
    ) {
      cleaned += text[i];
    }
  }
  return cleaned;
}

export function escapeXml(value: string | number | null | undefined): string {
  return stripInvalidXmlChars(String(value ?? ''))
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

export function columnIndexToLetter(colIndex: number): string {
  let n = Math.max(0, Math.floor(colIndex));
  let label = '';
  while (n >= 0) {
    label = String.fromCharCode((n % 26) + 65) + label;
    n = Math.floor(n / 26) - 1;
  }
  return label;
}

export function sanitizeSheetName(raw: string, usedNames: Set<string>): string {
  const base = (raw || 'Sheet')
    .replace(/[:\\/?*\[\]]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '') || 'Sheet';
  let candidate = base.slice(0, 31);
  let suffix = 2;
  while (usedNames.has(candidate.toLowerCase())) {
    const tag = ` (${suffix})`;
    candidate = base.slice(0, Math.max(1, 31 - tag.length)) + tag;
    suffix += 1;
  }
  usedNames.add(candidate.toLowerCase());
  return candidate;
}

function normalizeCell(raw: string | number | XlsxCellInput): XlsxCellInput {
  if (raw !== null && typeof raw === 'object' && 'value' in raw) {
    return raw;
  }
  if (typeof raw === 'number') {
    return { value: raw, style: Number.isInteger(raw) ? 9 : 5 };
  }
  return { value: raw ?? '', style: 4 };
}

function buildStylesXml(): string {
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <numFmts count="2">
    <numFmt numFmtId="164" formatCode="#,##0.00"/>
    <numFmt numFmtId="165" formatCode="#,##0"/>
  </numFmts>
  <fonts count="6">
    <font><sz val="11"/><color rgb="FF0F172A"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="13"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FF0369A1"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FF047857"/><name val="Calibri"/><family val="2"/></font>
    <font><b/><sz val="11"/><color rgb="FFBE123C"/><name val="Calibri"/><family val="2"/></font>
  </fonts>
  <fills count="6">
    <fill><patternFill patternType="none"/></fill>
    <fill><patternFill patternType="gray125"/></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF0B101E"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FF1E293B"/></patternFill></fill>
    <fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>
  </fills>
  <borders count="2">
    <border><left/><right/><top/><bottom/><diagonal/></border>
    <border>
      <left style="thin"><color rgb="FFCBD5E1"/></left>
      <right style="thin"><color rgb="FFCBD5E1"/></right>
      <top style="thin"><color rgb="FFCBD5E1"/></top>
      <bottom style="thin"><color rgb="FFCBD5E1"/></bottom>
      <diagonal/>
    </border>
  </borders>
  <cellStyleXfs count="1">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0"/>
  </cellStyleXfs>
  <cellXfs count="10">
    <xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
    <xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="3" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="center"/></xf>
    <xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>
    <xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="164" fontId="4" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="164" fontId="5" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
    <xf numFmtId="0" fontId="0" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment vertical="top"/></xf>
    <xf numFmtId="165" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="top"/></xf>
  </cellXfs>
  <cellStyles count="1">
    <cellStyle name="Normal" xfId="0" builtinId="0"/>
  </cellStyles>
  <dxfs count="0"/>
  <tableStyles count="0" defaultTableStyle="TableStyleMedium2" defaultPivotStyle="PivotStyleLight16"/>
</styleSheet>`;
}

interface ZipEntry {
  name: string;
  data: Uint8Array;
}

/**
 * Builds a standard PKZIP 2.0 (STORE) archive in memory from UTF-8 / binary entries.
 */
export function buildZipArchive(entries: ZipEntry[]): Uint8Array {
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  // Fixed valid MS-DOS timestamp (2026-01-01 00:00:00)
  const dosTime = 0x0000;
  const dosDate = 0x5c21;

  for (const entry of entries) {
    const nameBytes = utf8Encoder.encode(entry.name);
    const dataBytes = entry.data;
    const sum = crc32(dataBytes);
    const size = dataBytes.length;

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed (2.0)
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: 0 (STORE)
    lv.setUint16(10, dosTime, true);
    lv.setUint16(12, dosDate, true);
    lv.setUint32(14, sum, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true); // Extra length
    localHeader.set(nameBytes, 30);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true); // Version made by
    cv.setUint16(6, 20, true); // Version needed
    cv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    cv.setUint16(10, 0, true); // Compression method: 0 (STORE)
    cv.setUint16(12, dosTime, true);
    cv.setUint16(14, dosDate, true);
    cv.setUint32(16, sum, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true); // Extra
    cv.setUint16(32, 0, true); // Comment
    cv.setUint16(34, 0, true); // Disk number start
    cv.setUint16(36, 0, true); // Internal attributes
    cv.setUint32(38, 0, true); // External attributes
    cv.setUint32(42, offset, true); // Relative offset of local header
    centralHeader.set(nameBytes, 46);

    localParts.push(localHeader, dataBytes);
    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralDirSize = centralParts.reduce((acc, part) => acc + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory signature
  ev.setUint16(4, 0, true); // Disk number
  ev.setUint16(6, 0, true); // Start disk
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralDirSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true); // Comment length

  const totalSize = offset + centralDirSize + eocd.length;
  const archive = new Uint8Array(totalSize);
  let cursor = 0;
  for (const part of [...localParts, ...centralParts, eocd]) {
    archive.set(part, cursor);
    cursor += part.length;
  }
  return archive;
}

/**
 * Generates an ECMA-376 OOXML compliant .xlsx workbook binary from worksheet definitions.
 */
export function buildXlsxWorkbook(rawSheets: XlsxSheetInput[]): Uint8Array {
  const sheetsInput = rawSheets.length > 0 ? rawSheets : [{ name: 'Statement', rows: [['Empty']] }];
  const usedSheetNames = new Set<string>();
  const sheetNames = sheetsInput.map((s) => sanitizeSheetName(s.name, usedSheetNames));

  const sharedStrings: string[] = [];
  const sharedStringIndex = new Map<string, number>();
  let stringRefCount = 0;

  const internString = (text: string): number => {
    const clean = stripInvalidXmlChars(text);
    stringRefCount += 1;
    const existing = sharedStringIndex.get(clean);
    if (existing !== undefined) return existing;
    const idx = sharedStrings.length;
    sharedStrings.push(clean);
    sharedStringIndex.set(clean, idx);
    return idx;
  };

  const worksheetXmls: string[] = sheetsInput.map((sheet) => {
    const colWidths: number[] = [];
    let maxColCount = 1;
    const rowXmls: string[] = [];

    sheet.rows.forEach((rawRow, rIdx) => {
      const rowNum = rIdx + 1;
      maxColCount = Math.max(maxColCount, rawRow.length || 1);
      const cellXmls: string[] = [];

      rawRow.forEach((rawCell, cIdx) => {
        const cell = normalizeCell(rawCell);
        const colLetter = columnIndexToLetter(cIdx);
        const ref = `${colLetter}${rowNum}`;
        const styleId = cell.style ?? 4;

        if (cell.formula) {
          const safeFormula = stripInvalidXmlChars(cell.formula);
          const fallbackVal = typeof cell.value === 'number' && Number.isFinite(cell.value) ? cell.value : 0;
          cellXmls.push(`<c r="${ref}" s="${styleId}"><f>${escapeXml(safeFormula)}</f><v>${fallbackVal}</v></c>`);
          colWidths[cIdx] = Math.max(colWidths[cIdx] || 10, 14);
          return;
        }

        if (typeof cell.value === 'number' && Number.isFinite(cell.value)) {
          cellXmls.push(`<c r="${ref}" s="${styleId}" t="n"><v>${cell.value}</v></c>`);
          colWidths[cIdx] = Math.max(colWidths[cIdx] || 10, Math.min(45, String(cell.value).length + 5));
        } else {
          const textVal = String(cell.value ?? '');
          const sIdx = internString(textVal);
          cellXmls.push(`<c r="${ref}" s="${styleId}" t="s"><v>${sIdx}</v></c>`);
          const lineMax = Math.max(...textVal.split('\n').map((l) => l.length), 0);
          colWidths[cIdx] = Math.max(colWidths[cIdx] || 12, Math.min(48, lineMax + 4));
        }
      });

      const isHeaderOrBanner = rawRow.some((c) => {
        const st = typeof c === 'object' && c !== null && 'style' in c ? c.style : undefined;
        return st === 1 || st === 2 || st === 3;
      });
      const htAttr = isHeaderOrBanner ? ' ht="22" customHeight="1"' : '';
      rowXmls.push(`<row r="${rowNum}"${htAttr}>${cellXmls.join('')}</row>`);
    });

    const totalRows = Math.max(1, sheet.rows.length);
    const dimRef = `A1:${columnIndexToLetter(maxColCount - 1)}${totalRows}`;
    const colsXml = Array.from({ length: maxColCount }, (_, idx) => {
      const width = Math.max(12, Math.min(48, colWidths[idx] || 14));
      return `<col min="${idx + 1}" max="${idx + 1}" width="${width}" customWidth="1"/>`;
    }).join('');

    const merges = (sheet.merges || []).filter((m) => m.eCol > m.sCol || m.eRow > m.sRow);
    const mergeXml =
      merges.length > 0
        ? `<mergeCells count="${merges.length}">${merges
            .map(
              (m) =>
                `<mergeCell ref="${columnIndexToLetter(m.sCol)}${m.sRow + 1}:${columnIndexToLetter(m.eCol)}${m.eRow + 1}"/>`,
            )
            .join('')}</mergeCells>`
        : '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <dimension ref="${dimRef}"/>
  <sheetViews><sheetView workbookViewId="0"/></sheetViews>
  <sheetFormatPr defaultRowHeight="18"/>
  <cols>${colsXml}</cols>
  <sheetData>${rowXmls.join('')}</sheetData>
  ${mergeXml}
</worksheet>`;
  });

  const sharedStringsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<sst xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" count="${stringRefCount}" uniqueCount="${sharedStrings.length}">
${sharedStrings
  .map((str) => {
    const needsPreserve = /^\s|\s$|\n/.test(str);
    return `  <si><t${needsPreserve ? ' xml:space="preserve"' : ''}>${escapeXml(str)}</t></si>`;
  })
  .join('\n')}
</sst>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
  <Override PartName="/xl/sharedStrings.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sharedStrings+xml"/>
  ${sheetNames
    .map(
      (_, i) =>
        `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`,
    )
    .join('\n  ')}
</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/relationships">
  ${sheetNames
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`,
    )
    .join('\n  ')}
  <Relationship Id="rId${sheetNames.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
  <Relationship Id="rId${sheetNames.length + 2}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sharedStrings" Target="sharedStrings.xml"/>
</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    ${sheetNames
      .map((name, i) => `<sheet name="${escapeXml(name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`)
      .join('\n    ')}
  </sheets>
</workbook>`;

  const zipEntries: ZipEntry[] = [
    { name: '[Content_Types].xml', data: utf8Encoder.encode(contentTypesXml) },
    { name: '_rels/.rels', data: utf8Encoder.encode(rootRelsXml) },
    { name: 'xl/workbook.xml', data: utf8Encoder.encode(workbookXml) },
    { name: 'xl/_rels/workbook.xml.rels', data: utf8Encoder.encode(workbookRelsXml) },
    { name: 'xl/styles.xml', data: utf8Encoder.encode(buildStylesXml()) },
    { name: 'xl/sharedStrings.xml', data: utf8Encoder.encode(sharedStringsXml) },
    ...worksheetXmls.map((xml, idx) => ({
      name: `xl/worksheets/sheet${idx + 1}.xml`,
      data: utf8Encoder.encode(xml),
    })),
  ];

  return buildZipArchive(zipEntries);
}
