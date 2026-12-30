export async function compressImageFileToDataUrl(
  file: File,
  options: { maxWidth: number; maxHeight: number; preserveAlpha?: boolean; quality?: number }
): Promise<string> {
  if (!file.type.startsWith('image/')) {
    throw new Error('File harus berupa gambar (JPG, PNG, WebP, atau SVG).');
  }
  if (file.size > 10 * 1024 * 1024) {
    throw new Error('Ukuran gambar maksimal 10 MB.');
  }

  // Keep SVG as-is if small
  if (file.type === 'image/svg+xml') {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Gagal membaca file gambar SVG.'));
      reader.readAsDataURL(file);
    });
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gambar tidak dapat dibuka atau rusak.'));
      el.src = objectUrl;
    });

    const scale = Math.min(1, options.maxWidth / img.width, options.maxHeight / img.height);
    const width = Math.max(1, Math.round(img.width * scale));
    const height = Math.max(1, Math.round(img.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Browser tidak mendukung pemrosesan gambar.');
    }

    ctx.drawImage(img, 0, 0, width, height);
    const mimeType = options.preserveAlpha ? 'image/png' : 'image/jpeg';
    const quality = options.quality ?? 0.84;
    return canvas.toDataURL(mimeType, quality);
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
