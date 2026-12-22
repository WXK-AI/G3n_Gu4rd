/** Builds a small PDF, so that the tests need no binary file. */
export function createPdf(pages: { font: 'Helvetica' | 'STSong-Light'; lines: string[] }[]): Buffer {
    const objects: string[] = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${6 + i * 2} 0 R`).join(' ')}] >>`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
        // A Chinese font that is not embedded: reading it takes the character maps of pdf.js
        '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [5 0 R] >>',
        '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light '
            + '/CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 2 >> '
            + '/FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [-25 -254 1000 880] '
            + '/ItalicAngle 0 /Ascent 752 /Descent -271 /CapHeight 737 /StemV 58 >> >>',
    ];

    for (const { font, lines } of pages) {
        const show = lines.map((line, i) => {
            const text = font === 'Helvetica'
                ? `(${line.replace(/[()\\]/g, '\\$&')})`
                : `<${Buffer.from(line, 'utf16le').swap16().toString('hex')}>`;
            return `${i > 0 ? '0 -20 Td ' : ''}${text} Tj`;
        }).join('\n');
        const content = `BT /F1 14 Tf 72 700 Td\n${show}\nET`;
        const own = objects.length + 1;
        objects.push(
            `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents ${own + 1} 0 R `
                + `/Resources << /Font << /F1 ${font === 'Helvetica' ? 3 : 4} 0 R >> >> >>`,
            `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
        );
    }

    let file = '%PDF-1.4\n';
    const offsets = objects.map((body, i) => {
        const offset = file.length;
        file += `${i + 1} 0 obj\n${body}\nendobj\n`;
        return offset;
    });
    const xref = file.length;
    file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
        + offsets.map(offset => `${String(offset).padStart(10, '0')} 00000 n \n`).join('')
        + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(file, 'latin1');
}
