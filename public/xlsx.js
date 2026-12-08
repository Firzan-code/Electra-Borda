const encoder = new TextEncoder();

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(bytes) {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.name);
    const data = entry.data instanceof Uint8Array ? entry.data : encoder.encode(entry.data);
    const crc = crc32(data);
    const size = data.length;

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0x5421, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, size, true);
    lv.setUint32(22, size, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    local.set(nameBytes, 30);

    localParts.push(local, data);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0x5421, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, size, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);

    centralParts.push(central);
    offset += local.length + size;
  }

  const centralSize = centralParts.reduce((sum, part) => sum + part.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const output = new Uint8Array(totalSize);
  let pos = 0;
  for (const part of localParts) { output.set(part, pos); pos += part.length; }
  for (const part of centralParts) { output.set(part, pos); pos += part.length; }
  output.set(eocd, pos);
  return output;
}

function xmlEscape(value) {
  return String(value ?? '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '')
    .replace(/[&<>"']/g, ch => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' }[ch]));
}

function colLetter(index) {
  let n = index + 1;
  let out = '';
  while (n > 0) {
    const rem = (n - 1) % 26;
    out = String.fromCharCode(65 + rem) + out;
    n = Math.floor((n - 1) / 26);
  }
  return out;
}

function safeSheetName(raw, used) {
  let base = String(raw || 'Sheet')
    .replace(/[:\\/?*\[\]]/g, '-')
    .trim()
    .slice(0, 31) || 'Sheet';
  let name = base;
  let counter = 2;
  while (used.has(name.toLowerCase())) {
    const suffix = ` (${counter++})`;
    name = base.slice(0, 31 - suffix.length) + suffix;
  }
  used.add(name.toLowerCase());
  return name;
}

function renderCell(ref, cell) {
  if (cell === null || cell === undefined || cell === '') return '';
  if (typeof cell === 'object' && cell !== null && 'f' in cell) {
    const style = cell.s ?? 0;
    const cached = Number.isFinite(cell.v) ? `<v>${cell.v}</v>` : '';
    return `<c r="${ref}" s="${style}"><f>${xmlEscape(cell.f)}</f>${cached}</c>`;
  }
  const value = typeof cell === 'object' && cell !== null && 'v' in cell ? cell.v : cell;
  const style = typeof cell === 'object' && cell !== null && cell.s !== undefined ? cell.s : 0;
  if (typeof value === 'number' && Number.isFinite(value)) {
    return `<c r="${ref}" s="${style}"><v>${value}</v></c>`;
  }
  return `<c r="${ref}" s="${style}" t="inlineStr"><is><t>${xmlEscape(value)}</t></is></c>`;
}

function buildWorksheetXml({ rows, colWidths }) {
  const colsXml = colWidths?.length
    ? '<cols>' + colWidths.map((w, idx) => `<col min="${idx + 1}" max="${idx + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>'
    : '';
  const rowsXml = rows.map((row, rIdx) => {
    const rowNum = rIdx + 1;
    const cellsXml = row.map((cell, cIdx) => renderCell(`${colLetter(cIdx)}${rowNum}`, cell)).join('');
    return `<row r="${rowNum}">${cellsXml}</row>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">${colsXml}<sheetData>${rowsXml}</sheetData></worksheet>`;
}

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
  `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
  `<fonts count="3">` +
    `<font><sz val="11"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FF172E29"/><name val="Calibri"/></font>` +
    `<font><b/><sz val="11"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>` +
  `</fonts>` +
  `<fills count="4">` +
    `<fill><patternFill patternType="none"/></fill>` +
    `<fill><patternFill patternType="gray125"/></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FF173D32"/></patternFill></fill>` +
    `<fill><patternFill patternType="solid"><fgColor rgb="FFE4ECE6"/></patternFill></fill>` +
  `</fills>` +
  `<borders count="2">` +
    `<border><left/><right/><top/><bottom/><diagonal/></border>` +
    `<border>` +
      `<left style="thin"><color rgb="FFCFDAD3"/></left>` +
      `<right style="thin"><color rgb="FFCFDAD3"/></right>` +
      `<top style="thin"><color rgb="FFCFDAD3"/></top>` +
      `<bottom style="thin"><color rgb="FFCFDAD3"/></bottom>` +
      `<diagonal/>` +
    `</border>` +
  `</borders>` +
  `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>` +
  `<cellXfs count="5">` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>` +
    `<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>` +
    `<xf numFmtId="0" fontId="2" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
    `<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>` +
    `<xf numFmtId="0" fontId="1" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>` +
  `</cellXfs>` +
  `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>` +
  `</styleSheet>`;

export function buildGdssWorkbookXlsx({ scenario, result, publishedResult = null, roleResolver, confirmed = [], bordaUnlocked = false }) {
  const usedNames = new Set();
  const sheets = [];
  const altNames = scenario.alternatives.map(a => a.name);

  scenario.judges.forEach((dm, idx) => {
    const info = roleResolver(dm, idx);
    const isConf = dm.isConfirmed !== undefined ? dm.isConfirmed : confirmed[idx];
    const statusText = isConf ? 'Sudah dikonfirmasi' : 'Belum dikonfirmasi';
    const sheetName = safeSheetName(`Penilai ${info.code}`, usedNames);
    const weightCol = colLetter(4);
    const firstCritRow = 5;
    const lastCritRow = firstCritRow + scenario.criteria.length - 1;
    const totalWeight = dm.weights.reduce((sum, w) => sum + Number(w), 0);

    const rows = [
      [{ v: scenario.name || 'Skenario GDSS', s: 1 }],
      [{ v: `${info.code} - ${info.label}${info.isHighest ? ' (DM Tertinggi)' : ''}`, s: 1 }, '', '', { v: 'Status:', s: 1 }, { v: statusText, s: 0 }],
      [],
      ['Kode', 'Kriteria', 'Tipe', 'Satuan', 'Bobot', ...altNames].map(h => ({ v: h, s: 2 })),
      ...scenario.criteria.map((c, j) => [
        { v: c.code || `C${j + 1}`, s: 3 },
        { v: c.name, s: 3 },
        { v: c.type, s: 3 },
        { v: c.unit, s: 3 },
        { v: Number(dm.weights[j]), s: 3 },
        ...dm.matrix.map(r => ({ v: Number(r[j]), s: 3 }))
      ]),
      [
        { v: 'Total Bobot', s: 4 },
        { v: '', s: 4 },
        { v: '', s: 4 },
        { v: '', s: 4 },
        { f: `SUM(${weightCol}${firstCritRow}:${weightCol}${lastCritRow})`, v: totalWeight, s: 4 },
        ...altNames.map(() => ({ v: '', s: 4 }))
      ]
    ];

    sheets.push({
      name: sheetName,
      xml: buildWorksheetXml({
        rows,
        colWidths: [10, 26, 12, 18, 12, ...altNames.map(() => 14)]
      })
    });
  });

  const groupSource = publishedResult || (bordaUnlocked && result ? {
    status: result.status,
    judges: scenario.judges,
    group: result.group,
    individuals: result.individuals
  } : null);

  if (bordaUnlocked && groupSource) {
    const sheetName = safeSheetName('Hasil Borda', usedNames);
    const dmCols = groupSource.judges.map((dm, idx) => {
      const info = roleResolver(dm, idx);
      return `${info.code} (${info.short})`;
    });
    const firstDmCol = colLetter(2);
    const lastDmCol = colLetter(1 + groupSource.judges.length);
    const statusMap = {
      tie: 'Seri pada peringkat pertama',
      no_discrimination: 'Semua platform berbagi peringkat pertama',
      unique: 'Pemenang tunggal'
    };

    const rows = [
      [{ v: 'Hasil Konsensus Kelompok Borda', s: 1 }],
      [{ v: 'Status Hasil:', s: 1 }, { v: statusMap[groupSource.status] || groupSource.status, s: 0 }],
      [],
      ['Peringkat', 'Platform', ...dmCols, 'Total Poin Borda'].map(h => ({ v: h, s: 2 })),
      ...groupSource.group.map((row, rIdx) => {
        const excelRow = 5 + rIdx;
        return [
          { v: row.rank, s: 3 },
          { v: altNames[row.index], s: 3 },
          ...groupSource.individuals.map(ind => ({ v: Number(ind.ranks[row.index].points), s: 3 })),
          { f: `SUM(${firstDmCol}${excelRow}:${lastDmCol}${excelRow})`, v: Number(row.total), s: 4 }
        ];
      })
    ];

    sheets.push({
      name: sheetName,
      xml: buildWorksheetXml({
        rows,
        colWidths: [12, 18, ...dmCols.map(() => 24), 18]
      })
    });
  } else {
    const sheetName = safeSheetName('Status Konfirmasi', usedNames);
    const rows = [
      [{ v: 'Status Konfirmasi Decision Maker', s: 1 }],
      [{ v: 'Hasil Borda belum dihitung oleh DM01 atau Super Duper Admin.', s: 0 }],
      [],
      ['Kode', 'Peran Decision Maker', 'Hirarki', 'Status'].map(h => ({ v: h, s: 2 })),
      ...scenario.judges.map((dm, idx) => {
        const info = roleResolver(dm, idx);
        const isConf = dm.isConfirmed !== undefined ? dm.isConfirmed : confirmed[idx];
        return [
          { v: info.code, s: 3 },
          { v: info.label, s: 3 },
          { v: info.isHighest ? 'DM Pengawas Status' : 'User Biasa', s: 3 },
          { v: isConf ? 'Sudah dikonfirmasi' : 'Belum dikonfirmasi', s: 3 }
        ];
      })
    ];
    sheets.push({
      name: sheetName,
      xml: buildWorksheetXml({ rows, colWidths: [10, 38, 18, 22] })
    });
  }

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
      `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
      `<Default Extension="xml" ContentType="application/xml"/>` +
      `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
      `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>` +
      sheets.map((_, idx) => `<Override PartName="/xl/worksheets/sheet${idx + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
    `</Types>`;

  const rootRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
    `</Relationships>`;

  const workbookXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
      `<sheets>` +
        sheets.map((s, idx) => `<sheet name="${xmlEscape(s.name)}" sheetId="${idx + 1}" r:id="rId${idx + 1}"/>`).join('') +
      `</sheets>` +
    `</workbook>`;

  const workbookRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
      sheets.map((_, idx) => `<Relationship Id="rId${idx + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${idx + 1}.xml"/>`).join('') +
      `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
    `</Relationships>`;

  return createZip([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: rootRelsXml },
    { name: 'xl/workbook.xml', data: workbookXml },
    { name: 'xl/_rels/workbook.xml.rels', data: workbookRelsXml },
    { name: 'xl/styles.xml', data: STYLES_XML },
    ...sheets.map((s, idx) => ({ name: `xl/worksheets/sheet${idx + 1}.xml`, data: s.xml }))
  ]);
}
