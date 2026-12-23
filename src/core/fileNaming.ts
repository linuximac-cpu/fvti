import { AttachmentKind } from './schema';

/**
 * 计算按神州浩天网报规则的字符长度：
 * 「文件名长度请控制在50个字(100字符)内」
 * 中文/全角字符按 2 字符计，ASCII 按 1 字符计。
 */
export function calcFinanceCharLength(text: string): number {
  let len = 0;
  for (const ch of text) {
    len += ch.charCodeAt(0) > 127 ? 2 : 1;
  }
  return len;
}

/**
 * 清理 Windows/macOS 文件名非法字符
 */
export function sanitizeFileSegment(raw: string): string {
  return raw
    .replace(/[\\/:*?"<>|\r\n\t]+/g, '')
    .replace(/\s+/g, '')
    .trim();
}

/**
 * 构造符合网报「≤50个汉字(100字符)」限制的规范文件名，保留后缀与文档类型标识
 */
export function buildSafeFileName(
  projectBaseName: string,
  suffix: string,
  ext: string,
  maxChars = 100
): { fileName: string; truncated: boolean; charLength: number } {
  const cleanExt = ext.startsWith('.') ? ext : `.${ext}`;
  const cleanSuffix = sanitizeFileSegment(suffix);
  const cleanBase = sanitizeFileSegment(projectBaseName) || '未命名事项';
  const tail = `${cleanSuffix}${cleanExt}`;
  const tailLen = calcFinanceCharLength(tail);
  const budgetForBase = Math.max(4, maxChars - tailLen);

  let baseOut = '';
  let used = 0;
  let truncated = false;
  for (const ch of cleanBase) {
    const w = ch.charCodeAt(0) > 127 ? 2 : 1;
    if (used + w > budgetForBase) {
      truncated = true;
      break;
    }
    baseOut += ch;
    used += w;
  }

  const fileName = `${baseOut}${tail}`;
  return {
    fileName,
    truncated,
    charLength: calcFinanceCharLength(fileName),
  };
}

/**
 * 按审定蓝图第三节规范生成各类型标准归档文件名
 */
export function getStandardAttachmentName(
  kind: AttachmentKind,
  projectName: string,
  extra?: { invoiceLast6?: string; photoIndex?: number; originalName?: string }
): { fileName: string; truncated: boolean } {
  const base = projectName || '未命名事项';
  switch (kind) {
    case 'oa_approval_pdf':
      return buildSafeFileName(base, '请示审批单', '.pdf');
    case 'procurement_excel':
      return buildSafeFileName(base, '采购明细导入', '.xlsx');
    case 'procurement_application_pdf':
      return buildSafeFileName(base, '采购申请表', '.pdf');
    case 'fast_acceptance_draft':
      return buildSafeFileName(base, '快速验收单', '.docx');
    case 'fast_acceptance_signed_pdf':
      return buildSafeFileName(base, '快速验收单', '.pdf');
    case 'invoice_original': {
      const tail = extra?.invoiceLast6 ? `电子发票_${extra.invoiceLast6}` : '电子发票';
      return buildSafeFileName(base, tail, '.pdf');
    }
    case 'physical_photo': {
      const idx = extra?.photoIndex ?? 1;
      const origExt = extra?.originalName?.match(/\.[a-zA-Z0-9]+$/)?.[0] || '.jpg';
      return buildSafeFileName(base, `实物照_${idx}`, origExt);
    }
    case 'asset_fixed_pdf':
      return buildSafeFileName(base, '固定资产入库单', '.pdf');
    case 'asset_low_value_pdf':
      return buildSafeFileName(base, '低值品入库单', '.pdf');
    case 'asset_consumable_pdf':
      return buildSafeFileName(base, '易耗品入库单', '.pdf');
    case 'completion_notice_pdf':
      return buildSafeFileName(base, '办结通知书', '.pdf');
    default: {
      const raw = extra?.originalName || '附件.pdf';
      const dot = raw.lastIndexOf('.');
      const stem = dot > 0 ? raw.slice(0, dot) : raw;
      const ext = dot > 0 ? raw.slice(dot) : '.pdf';
      return buildSafeFileName(stem, '', ext);
    }
  }
}

export function buildArchiveRelativePath(projectFolder: string, fileName: string): string {
  const rawFolder = sanitizeFileSegment(projectFolder) || '未命名事项';
  // 限制归档子目录名不超过 30 个汉字（60 字符），避免超长路径问题
  let folder = '';
  let used = 0;
  for (const ch of rawFolder) {
    const w = ch.charCodeAt(0) > 127 ? 2 : 1;
    if (used + w > 60) break;
    folder += ch;
    used += w;
  }
  const cleanFile = fileName.replace(/[\\/:*?"<>|\r\n\t]+/g, '').trim() || '未命名文件.pdf';
  return `事项归档/${folder || '未命名事项'}/${cleanFile}`;
}

export function extractHostFromUrl(url?: string): string {
  if (!url) return '';
  try {
    return new URL(url).hostname;
  } catch {
    return '';
  }
}

/**
 * H2: 判断某次下载是否符合待命重命名规则（校验过期时间、扩展名/MIME 与来源主机）
 */
export function matchesPendingDownloadRule(
  rule:
    | {
        targetFileName: string;
        expiresAt: number;
        expectedExt?: string;
        sourceHost?: string;
      }
    | null
    | undefined,
  item: { filename?: string; mime?: string; url?: string; referrer?: string },
  now = Date.now()
): boolean {
  if (!rule || rule.expiresAt <= now) return false;

  const expectedExt = (
    rule.expectedExt || (rule.targetFileName.toLowerCase().endsWith('.pdf') ? '.pdf' : '')
  ).toLowerCase();
  const rawName = (item.filename || '').toLowerCase();
  const mime = (item.mime || '').toLowerCase();

  if (expectedExt === '.pdf') {
    const isPdf = rawName.endsWith('.pdf') || mime.includes('pdf');
    if (!isPdf) return false;
  } else if (expectedExt && rawName && !rawName.endsWith(expectedExt)) {
    return false;
  }

  if (rule.sourceHost) {
    const downloadHost = extractHostFromUrl(item.referrer) || extractHostFromUrl(item.url);
    if (downloadHost && downloadHost !== rule.sourceHost) {
      return false;
    }
  }

  return true;
}
