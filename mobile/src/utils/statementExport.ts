import { Platform, Share } from 'react-native';
import {
  ExportExpenseItem,
  ExportSettlementItem,
  StatementData,
  StatementOptions,
  buildNormalizedStatement,
  buildStatementXlsxSheets,
  generateGroupCsv,
  generateGroupExcelHtml,
  generateGroupPrintableHtml,
  generateGroupTextReport,
} from './statementFormatter';
import { buildXlsxWorkbook } from './xlsxBuilder';

export {
  ExportExpenseItem,
  ExportSettlementItem,
  StatementData,
  StatementOptions,
  buildNormalizedStatement,
  generateGroupCsv,
  generateGroupExcelHtml,
  generateGroupPrintableHtml,
  generateGroupTextReport,
};

function sanitizeFilenameBase(groupName?: string | null): string {
  const cleaned = (groupName || 'Group').replace(/[^a-zA-Z0-9_-]+/g, '_').replace(/^_+|_+$/g, '');
  return cleaned || 'Group';
}

function triggerWebBlobDownload(
  content: string | Uint8Array,
  mimeType: string,
  filename: string,
  withUtf8Bom = true,
): boolean {
  if (
    Platform.OS !== 'web' ||
    typeof window === 'undefined' ||
    typeof document === 'undefined'
  ) {
    return false;
  }

  try {
    const blobPart: BlobPart =
      typeof content === 'string'
        ? withUtf8Bom
          ? `\uFEFF${content}`
          : content
        : (content as unknown as BlobPart);
    const blob = new Blob([blobPart], { type: mimeType });
    const url = window.URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    link.style.display = 'none';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    // Delay revocation so Safari and mobile browsers finish reading the blob
    setTimeout(() => {
      try {
        window.URL.revokeObjectURL(url);
      } catch {
        // Ignore cleanup failures
      }
    }, 5000);
    return true;
  } catch {
    return false;
  }
}

function printViaHiddenIframe(html: string): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const iframe = document.createElement('iframe');
    iframe.style.position = 'fixed';
    iframe.style.right = '0';
    iframe.style.bottom = '0';
    iframe.style.width = '0';
    iframe.style.height = '0';
    iframe.style.border = '0';
    iframe.setAttribute('aria-hidden', 'true');
    document.body.appendChild(iframe);

    const doc = iframe.contentDocument || iframe.contentWindow?.document;
    if (!doc || !iframe.contentWindow) {
      document.body.removeChild(iframe);
      return false;
    }

    doc.open();
    doc.write(html);
    doc.close();

    setTimeout(() => {
      try {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      } catch {
        // Ignore print error after mount
      }
      setTimeout(() => {
        try {
          if (iframe.parentNode) {
            iframe.parentNode.removeChild(iframe);
          }
        } catch {
          // Ignore DOM cleanup errors
        }
      }, 60_000);
    }, 150);

    return true;
  } catch {
    return false;
  }
}

/**
 * Triggers native OOXML Excel workbook (.xlsx) download on Web or shares structured report on Native.
 */
export async function downloadGroupExcel(data: StatementData): Promise<boolean> {
  const cleanName = sanitizeFilenameBase(data.group.name);
  const filename = `FairShare_${cleanName}_Statement.xlsx`;

  if (Platform.OS === 'web') {
    const workbookBytes = buildXlsxWorkbook(buildStatementXlsxSheets(data));
    return triggerWebBlobDownload(
      workbookBytes,
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      filename,
      false,
    );
  }

  try {
    await Share.share({
      title: `FairShare Statement - ${data.group.name}`,
      message: generateGroupTextReport(data),
    });
    return true;
  } catch {
    return false;
  }
}

/**
 * Triggers UTF-8 BOM CSV download on Web or native Share Sheet on iOS/Android.
 */
export async function downloadGroupCsv(data: StatementData): Promise<boolean> {
  const csvContent = generateGroupCsv(data);
  const cleanName = sanitizeFilenameBase(data.group.name);
  const filename = `FairShare_${cleanName}_Statement.csv`;

  if (Platform.OS === 'web') {
    return triggerWebBlobDownload(csvContent, 'text/csv;charset=utf-8;', filename, true);
  }

  try {
    await Share.share({
      title: filename,
      message: csvContent,
    });
    return true;
  } catch {
    return false;
  }
}

export type PrintExportMethod = 'popup' | 'iframe' | 'download' | 'share' | 'failed';

/**
 * Opens executive printable report on Web (popup -> hidden iframe print -> HTML file fallback)
 * or shares readable statement summary on Native iOS/Android.
 */
export async function exportPrintableStatement(data: StatementData): Promise<PrintExportMethod> {
  const cleanName = sanitizeFilenameBase(data.group.name);
  const html = generateGroupPrintableHtml(data);

  if (Platform.OS === 'web' && typeof window !== 'undefined') {
    try {
      const printWindow = window.open('', '_blank');
      if (printWindow) {
        printWindow.document.open();
        printWindow.document.write(html);
        printWindow.document.close();
        try {
          printWindow.focus();
        } catch {
          // Ignore focus restrictions
        }
        return 'popup';
      }
    } catch {
      // Popup blocked — fall through to hidden iframe
    }

    if (printViaHiddenIframe(html)) {
      return 'iframe';
    }

    if (
      triggerWebBlobDownload(
        html,
        'text/html;charset=utf-8;',
        `FairShare_${cleanName}_Report.html`,
        true,
      )
    ) {
      return 'download';
    }

    return 'failed';
  }

  try {
    await Share.share({
      title: `FairShare Statement - ${data.group.name}`,
      message: generateGroupTextReport(data),
    });
    return 'share';
  } catch {
    return 'failed';
  }
}

/**
 * Synchronous popup-only wrapper retained for callers expecting boolean return.
 */
export function openPrintableStatement(data: StatementData): boolean {
  if (Platform.OS !== 'web' || typeof window === 'undefined') {
    return false;
  }
  const html = generateGroupPrintableHtml(data);
  try {
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.open();
      printWindow.document.write(html);
      printWindow.document.close();
      return true;
    }
  } catch {
    // Fall through
  }
  return printViaHiddenIframe(html);
}
