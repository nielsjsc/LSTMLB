import { domToBlob } from 'modern-screenshot';

export type ShareCardExportResult = 'copied' | 'downloaded' | 'shared' | 'failed';

async function toDataUrl(url: string): Promise<string | null> {
  try {
    const res = await fetch(url, { mode: 'cors' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function captureNodeToPngBlob(node: HTMLElement, scale: number = 2): Promise<Blob> {
  if (document.fonts?.ready) {
    await document.fonts.ready;
  }
  // Inline external <img> sources to data URLs so modern-screenshot never renders blank/broken boxes
  const imgs = Array.from(node.querySelectorAll('img'));
  const originals: Array<{ img: HTMLImageElement; src: string }> = [];
  await Promise.all(
    imgs.map(async (img) => {
      const origSrc = img.getAttribute('src') || '';
      if (origSrc && !origSrc.startsWith('data:')) {
        const dataUrl = await toDataUrl(img.src);
        if (dataUrl) {
          originals.push({ img, src: origSrc });
          img.setAttribute('src', dataUrl);
        }
      }
      if (!img.complete) {
        await new Promise<void>((resolve) => {
          img.addEventListener('load', () => resolve(), { once: true });
          img.addEventListener('error', () => resolve(), { once: true });
          setTimeout(resolve, 2500);
        });
      }
      if (typeof img.decode === 'function') {
        try {
          await img.decode();
        } catch {
          // Ignore decode errors on fallback images
        }
      }
    })
  );
  try {
    const blob = await domToBlob(node, {
      scale,
      backgroundColor: '#FFFFFF',
    });
    if (!blob) {
      throw new Error('Failed to rasterize share card');
    }
    return blob;
  } finally {
    for (const { img, src } of originals) {
      img.setAttribute('src', src);
    }
  }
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
