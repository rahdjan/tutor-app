"use server";

// ИИ-импорт: извлечение черновика задач из PDF/изображения/текста.
// Сохранение черновика идёт через обычный importTasksJson —
// то есть только после проверки и подтверждения репетитором.
import { requireTutor } from "@/lib/access";
import { extractTasksWithAi, type AiDraft } from "@/lib/ai-import";
import { consumeRateLimit, retryHint } from "@/lib/rate-limit";
import { prisma } from "@/lib/prisma";
import { resolveSubject } from "@/lib/topic-visibility";
import type { Subject } from "@/app/generated/prisma/enums";

export type AiImportState = {
  error?: string;
  drafts?: AiDraft[];
};

const MAX_FILE = 8 * 1024 * 1024;
/** Больше пяти страниц за раз модель не разбирает: ответ упирается в
 * max_tokens и обрезанный JSON уже не парсится. */
const MAX_FILES = 5;
/** Vercel рубит запрос примерно на 4,5 МБ — раньше, чем сработает
 * bodySizeLimit из next.config.ts. */
const MAX_TOTAL = 4 * 1024 * 1024;
const ALLOWED_TYPES = [
  "application/pdf",
  "text/plain",
  "image/jpeg",
  "image/png",
  "image/webp",
];

/** Заголовки общей программы предмета (школьная 5–11 класс для математики,
 * категории грамматики/речевых навыков для английского) + «Другое» — список,
 * по которому модель классифицирует задачи (см. lib/ai-import.ts). */
async function curriculumTopicTitles(subject: Subject): Promise<string[]> {
  const topics = await prisma.topic.findMany({
    where: { tutorId: null, exam: null, subject },
    select: { title: true },
    orderBy: [{ grade: "asc" }, { order: "asc" }],
  });
  return topics.map((t) => t.title);
}

export async function aiExtract(
  _prev: AiImportState,
  formData: FormData,
): Promise<AiImportState> {
  const session = await requireTutor(); // изоляция/доступ: только репетитор

  // Каждый вызов — платный запрос к внешней модели. Часовой и суточный лимит
  // вместе защищают и от быстрого случайного зацикливания, и от долгого спама.
  const hourly = await consumeRateLimit(`ai:h:${session.user.id}`, { windowSec: 3600, max: 10 });
  if (!hourly.allowed) {
    return { error: `Слишком много запросов к ИИ-импорту за час. ${retryHint(hourly.retryAfterSec)}` };
  }
  const daily = await consumeRateLimit(`ai:d:${session.user.id}`, { windowSec: 86400, max: 40 });
  if (!daily.allowed) {
    return { error: `Дневной лимит ИИ-импорта исчерпан. ${retryHint(daily.retryAfterSec)}` };
  }

  const subject = resolveSubject(session.user);
  const pastedText = String(formData.get("text") ?? "").trim();
  const topics = await curriculumTopicTitles(subject);

  // getAll: инпут с multiple даёт по записи на файл в порядке выбора, обычный
  // одиночный инпут — ровно одну. Порядок записей = порядок страниц.
  const uploads = formData
    .getAll("file")
    .filter((v): v is File => v instanceof File && v.size > 0);

  if (uploads.length > 0) {
    if (uploads.length > MAX_FILES) {
      return {
        error: `За один раз можно загрузить до ${MAX_FILES} файлов — остальные страницы отправьте следующим запросом.`,
      };
    }
    let total = 0;
    for (const file of uploads) {
      const mime = file.type || "application/pdf";
      if (!ALLOWED_TYPES.includes(mime)) {
        return { error: "Поддерживаются PDF, изображения (JPEG/PNG/WEBP) и текстовые файлы (.txt)." };
      }
      if (file.size > MAX_FILE) {
        return { error: "Файл больше 8 МБ. Сожмите PDF или разбейте на части." };
      }
      total += file.size;
    }
    if (total > MAX_TOTAL) {
      return { error: "Все файлы вместе больше 4 МБ — отправьте меньше страниц за раз." };
    }
    // Пачкой имеет смысл грузить только фото: PDF уже многостраничный,
    // а .txt читается отдельной ветвью ниже.
    if (uploads.length > 1 && uploads.some((f) => !f.type.startsWith("image/"))) {
      return { error: "PDF и .txt загружайте по одному — пачкой можно только фото." };
    }
    if (uploads.length === 1 && uploads[0].type === "text/plain") {
      const text = await uploads[0].text();
      const result = await extractTasksWithAi({ text, topics, subject });
      return result.ok ? { drafts: result.drafts } : { error: result.error };
    }
    const files = await Promise.all(
      uploads.map(async (file) => ({
        mimeType: file.type || "application/pdf",
        base64: Buffer.from(await file.arrayBuffer()).toString("base64"),
      })),
    );
    const result = await extractTasksWithAi({ files, topics, subject });
    return result.ok ? { drafts: result.drafts } : { error: result.error };
  }

  // Файлы имеют приоритет над вставленным текстом: если пришло и то и другое,
  // текст молча игнорируется — так было и раньше, менять не стали.
  if (!pastedText) {
    return { error: "Загрузите PDF или вставьте текст с задачами." };
  }
  if (pastedText.length > 100_000) {
    return { error: "Текст слишком длинный — разбейте на части." };
  }
  const result = await extractTasksWithAi({ text: pastedText, topics, subject });
  return result.ok ? { drafts: result.drafts } : { error: result.error };
}
