"use server";

// Server actions банка задач. Изоляция: все операции фильтруются по tutorId.
import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { prisma } from "@/lib/prisma";
import { requireTutor } from "@/lib/access";
import { consumeRateLimit, retryHint } from "@/lib/rate-limit";
import { createTasksFromRaw, type RawTask } from "@/lib/task-import";
import { resolveSubject, visibleTopicsWhere } from "@/lib/topic-visibility";
import type { AnswerType } from "@/app/generated/prisma/enums";
import type { FormState } from "@/app/actions/auth";

function readTaskFields(formData: FormData) {
  const statement = String(formData.get("statement") ?? "").trim();
  const answerTypeRaw = String(formData.get("answerType") ?? "SHORT");
  const answerType: AnswerType =
    answerTypeRaw === "DETAILED" ? "DETAILED" : "SHORT";
  const answer = String(formData.get("answer") ?? "").trim() || null;
  const solution = String(formData.get("solution") ?? "").trim() || null;
  const difficultyRaw = Number(formData.get("difficulty") ?? 3);
  const difficulty =
    Number.isInteger(difficultyRaw) && difficultyRaw >= 1 && difficultyRaw <= 5
      ? difficultyRaw
      : 3;
  const source = String(formData.get("source") ?? "").trim() || null;
  const tags = String(formData.get("tags") ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
  const topicId = String(formData.get("topicId") ?? "").trim() || null;
  return { statement, answerType, answer, solution, difficulty, source, tags, topicId };
}

/** Тема доступна репетитору: из общего кодификатора его предмета или своя. */
async function resolveAllowedTopicId(
  topicId: string | null,
  user: { id: string; subject?: string | null },
) {
  if (!topicId) return null;
  const topic = await prisma.topic.findFirst({
    where: { id: topicId, ...visibleTopicsWhere(user) },
    select: { id: true },
  });
  return topic?.id ?? null;
}

export async function createTask(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireTutor();
  const fields = readTaskFields(formData);
  if (!fields.statement) return { error: "Введите условие задачи." };
  if (fields.answerType === "SHORT" && !fields.answer) {
    return { error: "Для задачи с кратким ответом укажите ответ — иначе автопроверка не сработает." };
  }

  await prisma.task.create({
    data: {
      ...fields,
      topicId: await resolveAllowedTopicId(fields.topicId, session.user),
      tutorId: session.user.id,
    },
  });
  redirect("/tutor/tasks");
}

export async function updateTask(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireTutor();
  const id = String(formData.get("id") ?? "");
  const fields = readTaskFields(formData);
  if (!fields.statement) return { error: "Введите условие задачи." };
  if (fields.answerType === "SHORT" && !fields.answer) {
    return { error: "Для задачи с кратким ответом укажите ответ." };
  }

  const updated = await prisma.task.updateMany({
    where: { id, tutorId: session.user.id },
    data: {
      ...fields,
      topicId: await resolveAllowedTopicId(fields.topicId, session.user),
    },
  });
  if (updated.count === 0) return { error: "Задача не найдена." };

  revalidatePath("/tutor/tasks");
  revalidatePath(`/tutor/tasks/${id}`);
  return { ok: true };
}

export async function deleteTask(
  _prev: FormState,
  formData: FormData,
): Promise<FormState> {
  const session = await requireTutor();
  const id = String(formData.get("id") ?? "");
  await prisma.task.deleteMany({ where: { id, tutorId: session.user.id } });
  redirect("/tutor/tasks");
}

// ---------- Импорт JSON ----------

export type ImportReport = {
  error?: string;
  ok?: boolean;
  created?: number;
  problems?: string[];
};

/** Импорт массива задач из JSON (формат: см. экспорт). */
export async function importTasksJson(
  _prev: ImportReport,
  formData: FormData,
): Promise<ImportReport> {
  const session = await requireTutor();
  const tutorId = session.user.id;
  const subject = resolveSubject(session.user);

  const limit = await consumeRateLimit(`import:${tutorId}`, { windowSec: 3600, max: 10 });
  if (!limit.allowed) {
    return { error: `Слишком много импортов за час. ${retryHint(limit.retryAfterSec)}` };
  }

  // JSON приходит либо файлом, либо текстом из textarea.
  let raw = String(formData.get("json") ?? "").trim();
  const file = formData.get("file");
  if (!raw && file instanceof File && file.size > 0) {
    if (file.size > 2 * 1024 * 1024) {
      return { error: "Файл больше 2 МБ. Разбейте импорт на части." };
    }
    raw = await file.text();
  }
  if (!raw) return { error: "Вставьте JSON или выберите файл." };

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { error: "Не получилось разобрать JSON — проверьте синтаксис." };
  }
  const list = Array.isArray(parsed) ? (parsed as RawTask[]) : null;
  if (!list) return { error: "Ожидается массив задач: [ { ... }, { ... } ]." };
  if (list.length === 0) return { error: "Массив пуст." };
  if (list.length > 500) return { error: "За один раз можно импортировать до 500 задач." };

  const { createdIds, problems } = await createTasksFromRaw(list, tutorId, subject);

  revalidatePath("/tutor/tasks");
  return { ok: true, created: createdIds.length, problems };
}
