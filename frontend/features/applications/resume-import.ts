export const resumeTextLimit = 10_000;

export async function readResume(file: File): Promise<string> {
  if (file.size === 0 || file.size > 5 * 1024 * 1024) {
    throw new Error('Выбери непустой файл размером до 5 МБ.');
  }

  const extension = file.name.split('.').at(-1)?.toLowerCase();
  let text: string;
  if (extension === 'txt') {
    text = await file.text();
    if (text.includes('\ufffd') || text.includes('\u0000')) {
      throw new Error('Сохрани текстовый файл в кодировке UTF-8.');
    }
  } else if (extension === 'docx') {
    const mammoth = await import('mammoth');
    text = (await mammoth.extractRawText({ arrayBuffer: await file.arrayBuffer() })).value;
  } else if (extension === 'pdf') {
    const { getDocumentProxy } = await import('unpdf');
    const pdf = await getDocumentProxy(new Uint8Array(await file.arrayBuffer()), { isEvalSupported: false });
    try {
      if (pdf.numPages > 30) throw new Error('Для импорта сократи PDF до 30 страниц.');
      const pages: string[] = [];
      for (let index = 1; index <= pdf.numPages; index++) {
        const page = await pdf.getPage(index);
        const { items } = await page.getTextContent();
        pages.push(items.map((item) => 'str' in item ? item.str + (item.hasEOL ? '\n' : ' ') : '').join('').trim());
      }
      text = pages.join('\n\n');
    } finally {
      await pdf.destroy();
    }
  } else {
    throw new Error('Поддерживаются PDF, DOCX и TXT.');
  }
  const cleaned = text.replace(/\u0000/g, '').replace(/[ \t]+\n/g, '\n').trim();
  if (!cleaned) throw new Error('Файл без текстового слоя. Вставь текст или загрузи текстовую версию резюме.');
  return cleaned;
}
