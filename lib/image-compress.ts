// Сжатие фото в браузере: Vercel не пропускает запросы больше 4,5 МБ,
// а снимок с камеры обычно тяжелее.
//
// БРАУЗЕРНЫЙ модуль (createImageBitmap/canvas) — импортировать только из
// компонентов с "use client".

type CompressOptions = {
  /** Длинная сторона результата в пикселях */
  maxSide?: number;
  /** Качество JPEG, 0…1 */
  quality?: number;
};

export async function compressImage(
  file: File,
  { maxSide = 2000, quality = 0.85 }: CompressOptions = {},
): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const width = Math.round(bitmap.width * scale);
    const height = Math.round(bitmap.height * scale);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) {
      bitmap.close();
      return file;
    }
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close(); // иначе несколько снимков подряд держат в памяти всё сырьё
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", quality),
    );
    if (!blob) return file;
    // Если сжатие не помогло, а исходник и так мал — оставляем как есть
    if (blob.size >= file.size && file.size < 3 * 1024 * 1024) return file;
    return new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", {
      type: "image/jpeg",
    });
  } catch {
    // Формат не декодировался (редкий случай) — отправим оригинал
    return file;
  }
}

/**
 * Последовательно, а не Promise.all: несколько больших bitmap разом выедают
 * память мобильного браузера и вкладка падает.
 */
export async function compressImages(
  files: File[],
  options?: CompressOptions,
): Promise<File[]> {
  const out: File[] = [];
  for (const file of files) out.push(await compressImage(file, options));
  return out;
}
