export {
  buildArchiveRelativePath,
  buildSafeFileName,
  calcFinanceCharLength,
  getStandardAttachmentName,
  sanitizeFileSegment,
} from './fileNaming';

/**
 * 轻量 PDF 页数解析器：
 * 1) 在浏览器扩展环境优先使用离线 pdfjs-dist 读取精准页数；
 * 2) 若 PDF 简单或处于无 Worker 环境，回退到 PDF 二进制对象结构解析（/Type /Page 与 /Count）。
 */
export async function countPdfPages(buffer: ArrayBuffer): Promise<number> {
  if (typeof window !== 'undefined' && typeof chrome !== 'undefined' && chrome.runtime?.getURL) {
    try {
      const pdfjs = await import('pdfjs-dist');
      pdfjs.GlobalWorkerOptions.workerSrc = chrome.runtime.getURL('pdf.worker.min.mjs');
      const task = pdfjs.getDocument({
        data: new Uint8Array(buffer.slice(0)),
        cMapUrl: chrome.runtime.getURL('pdfjs/cmaps/'),
        cMapPacked: true,
        standardFontDataUrl: chrome.runtime.getURL('pdfjs/standard_fonts/'),
        isEvalSupported: false,
      });
      const doc = await task.promise;
      const numPages = doc.numPages;
      await doc.destroy();
      if (numPages > 0) return numPages;
    } catch {
      // 回退到二进制快速解析
    }
  }

  return countPdfPagesHeuristic(buffer);
}

/**
 * 纯二进制启发式 PDF 页数统计（零外部依赖，兼容 Node/Vitest 与压缩较少的内网报表 PDF）
 */
export function countPdfPagesHeuristic(buffer: ArrayBuffer): number {
  const bytes = new Uint8Array(buffer);
  let text = '';
  const chunkSize = 32768;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    text += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }

  const pagesDictMatches = [...text.matchAll(/\/Type\s*\/Pages\b[\s\S]{0,200}?\/Count\s+(\d+)/g)];
  if (pagesDictMatches.length > 0) {
    const counts = pagesDictMatches.map((m) => parseInt(m[1], 10)).filter((n) => n > 0 && n < 5000);
    if (counts.length > 0) {
      return Math.max(...counts);
    }
  }

  const pageObjMatches = text.match(/\/Type\s*\/Page\b(?!s)/g);
  if (pageObjMatches && pageObjMatches.length > 0) {
    return pageObjMatches.length;
  }

  return 1;
}
