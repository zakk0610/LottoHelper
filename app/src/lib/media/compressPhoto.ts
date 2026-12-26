export interface CompressedPhotoResult {
  dataUrl: string;
  sizeBytes: number;
  width: number;
  height: number;
}

/**
 * 將手機拍攝的日報表照片壓縮為長邊 ≤ maxDim 的 JPEG，兼顧字跡清晰度與儲存空間。
 */
export async function compressReportPhoto(
  file: File,
  maxDim = 1600,
  quality = 0.78,
): Promise<CompressedPhotoResult> {
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const image = new Image();
      image.onload = () => resolve(image);
      image.onerror = () => reject(new Error('無法讀取圖片檔案'));
      image.src = objectUrl;
    });

    const scale = Math.min(1, maxDim / Math.max(img.width, img.height));
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('瀏覽器不支援圖片壓縮畫布');

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(img, 0, 0, width, height);

    const dataUrl = canvas.toDataURL('image/jpeg', quality);
    const base64Part = dataUrl.split(',')[1] || '';
    const sizeBytes = Math.round((base64Part.length * 3) / 4);

    return { dataUrl, sizeBytes, width, height };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
