import { domToBlob } from 'modern-screenshot';

export type ShareCardExportResult = 'copied' | 'downloaded' | 'shared' | 'failed';

export async function captureNodeToPngBlob(node: HTMLElement, scale: number = 2): Promise<Blob> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }
  const blob = await domToBlob(node, {
    scale,
    backgroundColor: '#FFFFFF',
  });
  if (!blob) {
    throw new Error('Failed to rasterize share card');
  }
  return blob;
}

export function triggerPngDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function copyShareCardOrDownload(
  node: HTMLElement,
  filename: string
): Promise<'copied' | 'downloaded'> {
  const canClipboardWrite =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.clipboard?.write) &&
    typeof ClipboardItem !== 'undefined';

  if (canClipboardWrite) {
    try {
      // Pass Promise<Blob> directly to ClipboardItem so Safari/WebKit preserves user-gesture context
      const item = new ClipboardItem({
        'image/png': captureNodeToPngBlob(node, 2),
      });
      await navigator.clipboard.write([item]);
      return 'copied';
    } catch {
      // Fall through to PNG download if clipboard image write is blocked/unsupported
    }
  }

  const blob = await captureNodeToPngBlob(node, 2);
  triggerPngDownload(blob, filename);
  return 'downloaded';
}

export async function downloadShareCard(node: HTMLElement, filename: string): Promise<'downloaded'> {
  const blob = await captureNodeToPngBlob(node, 2);
  triggerPngDownload(blob, filename);
  return 'downloaded';
}

export async function shareOrDownloadMobileCard(
  node: HTMLElement,
  filename: string,
  title: string
): Promise<'shared' | 'downloaded'> {
  const blob = await captureNodeToPngBlob(node, 2);
  const pngFile = new File([blob], filename, { type: 'image/png' });
  if (
    typeof navigator !== 'undefined' &&
    typeof navigator.share === 'function' &&
    navigator.canShare?.({ files: [pngFile] })
  ) {
    await navigator.share({
      files: [pngFile],
      title,
    });
    return 'shared';
  }
  triggerPngDownload(blob, filename);
  return 'downloaded';
}
