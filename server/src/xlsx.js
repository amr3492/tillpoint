/**
 * A small, dependency-free writer for real Excel workbooks (.xlsx).
 *
 * Why hand-rolled instead of a library: Tillpoint runs on a free hosting tier with a
 * minimal dependency list, and a report export only needs a fraction of what a full
 * spreadsheet library does. An .xlsx file is a ZIP archive of a few XML parts, so we
 * build those parts ourselves with Node's built-in zlib and no third-party package.
 *
 * What this produces: one worksheet per report, a styled title and subtitle block,
 * a frozen, styled header row, column widths, currency number formatting, and an
 * optional bold totals row. Excel, LibreOffice, Google Sheets and Numbers all read it.
 *
 * The API is intentionally narrow:
 *   buildWorkbook([{ name, rightToLeft, title, subtitle, columns, rows, totals }]) -> Buffer
 * where each column is { header, width, money } and each row is an array of values in
 * column order. `money` columns are written as numbers with a #,##0.00 format so the
 * reader can still sum them; nothing is exported as a pre-formatted text string.
 */
const zlib = require('node:zlib');

/* ---------- CRC-32, required by the ZIP container ---------- */
const CRC_TABLE = (() => {
  const table = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c;
  }
  return table;
})();

/** CRC-32 of a buffer, as an unsigned 32-bit number. */
function crc32(buffer) {
  let crc = -1;
  for (let i = 0; i < buffer.length; i++) crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ -1) >>> 0;
}

/* ---------- XML helpers ---------- */
/** Escape a value so it is safe inside XML text and attributes. */
function escapeXml(value) {
  return String(value).replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
}

/** 1 -> A, 27 -> AA. Spreadsheet column names. */
function columnName(index) {
  let name = '';
  let n = index;
  while (n > 0) {
    const remainder = (n - 1) % 26;
    name = String.fromCharCode(65 + remainder) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

/* ---------- styles ----------
 * Cell style indexes below (s="N") point into cellXfs in this stylesheet:
 *   0 body text · 1 bold · 2 header (bold, white on dark) · 3 money · 4 money bold
 *   5 totals label (bold, top border) · 6 title · 7 subtitle · 8 integer
 */
const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="1"><numFmt numFmtId="164" formatCode="#,##0.00"/></numFmts>
<fonts count="4">
<font><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><name val="Calibri"/></font>
<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>
<font><b/><sz val="14"/><name val="Calibri"/></font>
</fonts>
<fills count="3">
<fill><patternFill patternType="none"/></fill>
<fill><patternFill patternType="gray125"/></fill>
<fill><patternFill patternType="solid"><fgColor rgb="FF0F766E"/><bgColor indexed="64"/></patternFill></fill>
</fills>
<borders count="2">
<border><left/><right/><top/><bottom/><diagonal/></border>
<border><left/><right/><top style="thin"><color rgb="FF9CA3AF"/></top><bottom/><diagonal/></border>
</borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="9">
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="2" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1" applyAlignment="1"><alignment vertical="center" wrapText="1"/></xf>
<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
<xf numFmtId="164" fontId="1" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="1" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1"/>
<xf numFmtId="0" fontId="3" fillId="0" borderId="0" xfId="0" applyFont="1"/>
<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>
<xf numFmtId="3" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>
</cellXfs>
</styleSheet>`;

const STYLE = { text: 0, bold: 1, header: 2, money: 3, moneyTotal: 4, totalLabel: 5, title: 6, subtitle: 7, integer: 8 };

/* ---------- worksheet XML ---------- */
/** One cell as XML. Strings use inlineStr so no shared-string table is needed. */
function cellXml(rowIndex, colIndex, value, styleIndex) {
  if (value === null || value === undefined || value === '') return '';
  const ref = `${columnName(colIndex)}${rowIndex}`;
  const style = styleIndex === undefined ? '' : ` s="${styleIndex}"`;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}"${style}><v>${value}</v></c>`;
  }
  return `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
}

/** Build xl/worksheets/sheetN.xml for one report sheet. */
function sheetXml(sheet) {
  const columns = sheet.columns || [];
  const width = Math.max(columns.length, 1);
  const lastCol = columnName(width);
  const headerRow = 4;
  const rows = [];

  // Title and subtitle sit above the table, merged across the full width.
  rows.push(`<row r="1" ht="22" customHeight="1">${cellXml(1, 1, sheet.title || sheet.name, STYLE.title)}</row>`);
  rows.push(`<row r="2">${cellXml(2, 1, sheet.subtitle || '', STYLE.subtitle)}</row>`);
  rows.push(`<row r="3"/>`);
  rows.push(`<row r="${headerRow}">${columns.map((column, i) => cellXml(headerRow, i + 1, column.header, STYLE.header)).join('')}</row>`);

  (sheet.rows || []).forEach((row, r) => {
    const rowIndex = headerRow + 1 + r;
    const cells = row.map((value, c) => {
      const column = columns[c] || {};
      const style = column.money ? STYLE.money : column.integer ? STYLE.integer : STYLE.text;
      return cellXml(rowIndex, c + 1, value, style);
    }).join('');
    rows.push(`<row r="${rowIndex}">${cells}</row>`);
  });

  if (sheet.totals) {
    const rowIndex = headerRow + 1 + (sheet.rows || []).length;
    const cells = sheet.totals.map((value, c) => {
      const column = columns[c] || {};
      const style = column.money ? STYLE.moneyTotal : STYLE.totalLabel;
      return cellXml(rowIndex, c + 1, value, style);
    }).join('');
    rows.push(`<row r="${rowIndex}">${cells}</row>`);
  }

  const cols = columns.map((column, i) => `<col min="${i + 1}" max="${i + 1}" width="${column.width || 16}" customWidth="1"/>`).join('');
  const view = sheet.rightToLeft
    ? `<sheetView rightToLeft="1" workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView>`
    : `<sheetView workbookViewId="0"><pane ySplit="${headerRow}" topLeftCell="A${headerRow + 1}" activePane="bottomLeft" state="frozen"/></sheetView>`;

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<dimension ref="A1:${lastCol}${headerRow + (sheet.rows || []).length + 1}"/>
<sheetViews>${view}</sheetViews>
<sheetFormatPr defaultRowHeight="15"/>
<cols>${cols}</cols>
<sheetData>${rows.join('')}</sheetData>
<mergeCells count="2"><mergeCell ref="A1:${lastCol}1"/><mergeCell ref="A2:${lastCol}2"/></mergeCells>
<pageMargins left="0.4" right="0.4" top="0.5" bottom="0.5" header="0.3" footer="0.3"/>
</worksheet>`;
}

/* ---------- workbook parts ---------- */
function workbookXml(sheets) {
  const entries = sheets.map((sheet, i) => `<sheet name="${escapeXml(sheet.name.slice(0, 31))}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
<sheets>${entries}</sheets>
</workbook>`;
}

function workbookRels(sheets) {
  const sheetRels = sheets.map((sheet, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheetRels}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
}

function contentTypes(sheets) {
  const overrides = sheets.map((sheet, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
${overrides}
<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;
}

const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

/* ---------- ZIP container ---------- */
/**
 * Write a ZIP archive with deflated entries. Each entry gets a local header, the
 * compressed bytes, and a central-directory record, which is what every unzip
 * implementation (including Excel's) expects.
 */
function zip(entries) {
  const chunks = [];
  const central = [];
  let offset = 0;
  for (const entry of entries) {
    const name = Buffer.from(entry.name, 'utf8');
    const data = Buffer.from(entry.data, 'utf8');
    const deflated = zlib.deflateRawSync(data);
    const checksum = crc32(data);

    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0, 6); // flags
    local.writeUInt16LE(8, 8); // deflate
    local.writeUInt16LE(0, 10); // time
    local.writeUInt16LE(0, 12); // date
    local.writeUInt32LE(checksum, 14);
    local.writeUInt32LE(deflated.length, 18);
    local.writeUInt32LE(data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    chunks.push(local, name, deflated);

    const dir = Buffer.alloc(46);
    dir.writeUInt32LE(0x02014b50, 0);
    dir.writeUInt16LE(20, 4);
    dir.writeUInt16LE(20, 6);
    dir.writeUInt16LE(0, 8);
    dir.writeUInt16LE(8, 10);
    dir.writeUInt16LE(0, 12);
    dir.writeUInt16LE(0, 14);
    dir.writeUInt32LE(checksum, 16);
    dir.writeUInt32LE(deflated.length, 20);
    dir.writeUInt32LE(data.length, 24);
    dir.writeUInt16LE(name.length, 28);
    dir.writeUInt16LE(0, 30);
    dir.writeUInt16LE(0, 32);
    dir.writeUInt16LE(0, 34);
    dir.writeUInt16LE(0, 36);
    dir.writeUInt32LE(0, 38);
    dir.writeUInt32LE(offset, 42);
    central.push(dir, name);

    offset += local.length + name.length + deflated.length;
  }
  const centralBuffer = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(0, 4);
  end.writeUInt16LE(0, 6);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(centralBuffer.length, 12);
  end.writeUInt32LE(offset, 16);
  end.writeUInt16LE(0, 20);
  return Buffer.concat([...chunks, centralBuffer, end]);
}

/**
 * Build a complete .xlsx file from a list of sheets and return it as a Buffer.
 * Every sheet needs a unique name of 31 characters or fewer.
 */
function buildWorkbook(sheets) {
  const parts = [
    { name: '[Content_Types].xml', data: contentTypes(sheets) },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'xl/workbook.xml', data: workbookXml(sheets) },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRels(sheets) },
    { name: 'xl/styles.xml', data: STYLES_XML }
  ];
  sheets.forEach((sheet, i) => parts.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(sheet) }));
  return zip(parts);
}

module.exports = { buildWorkbook };
