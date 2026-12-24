/** A PDF with these lines of text on one page: enough for the resume parser. */
export function pdfOf(lines: string[]): Buffer {
  const text = lines.map((line) => `(${line.replace(/[\\()]/g, '\\$&')}) Tj T*`).join('\n')
  const content = `BT /F1 11 Tf 15 TL 50 780 Td\n${text}\nET`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>',
  ]
  let file = '%PDF-1.4\n'
  const starts = objects.map((object, i) => {
    const start = file.length
    file += `${i + 1} 0 obj\n${object}\nendobj\n`
    return start
  })
  const xref = file.length
  file += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  file += starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')
  file += `trailer << /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return Buffer.from(file, 'latin1')
}

/** Asha's next resume, with another email. It says less than the parser hopes for: there is no
 * grade, and the second project has one point. */
export const NEW_RESUME = pdfOf([
  'Asha Example',
  'asha.new@example.com | +91 90000 00000 | github.com/example',
  'EDUCATION',
  'Sahyadri Institute of Technology 2022 - 2026',
  'B.E. Computer Science',
  'SKILLS',
  'Python, PyTorch, FastAPI, FAISS, SQL, Docker, scikit-learn, Pandas, NumPy',
  'PROJECTS',
  'Clinic Notes Assistant Jan 2026 - May 2026',
  '\x95 Question answering over clinic notes, with cited sources.',
  '\x95 Raised answer accuracy from 71% to 84% on 200 questions.',
  'Agent Planner Jun 2026 - Aug 2026',
  '\x95 Planner routes tasks across five agents.',
])
