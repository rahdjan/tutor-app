// Создание задач банка из «сырого» массива формата импорта
// (см. экспорт: app/tutor/tasks/export/route.ts).
//
// Живёт в lib/, а НЕ в app/actions/: у файла с "use server" каждый экспорт
// становится публичной POST-точкой, а эта функция принимает tutorId
// параметром — как action она была бы дырой (массовое создание задач от
// чужого имени). Проверку доступа делает вызывающий action.
//
// Серверный модуль: тянет prisma.
import { prisma } from "@/lib/prisma";
import { parseTopicCode } from "@/lib/task-codes";
import { OTHER_TOPIC_TITLE } from "@/lib/curriculum-topics";
import type { AnswerType, Subject } from "@/app/generated/prisma/enums";

export type RawTask = Record<string, unknown>;

export type CreateTasksResult = {
  /** id созданных задач, в порядке следования во входном массиве */
  createdIds: string[];
  /** По одной строке на пропущенную/спорную задачу — импорт не прерывается */
  problems: string[];
};

function str(v: unknown): string | null {
  return typeof v === "string" && v.trim() ? v.trim() : null;
}

/**
 * Создаёт задачи по одной: некорректная задача попадает в problems, а не
 * рушит весь импорт. Возвращает id, чтобы вызывающий код мог сразу сложить
 * задачи в рабочий лист (app/actions/worksheets.ts).
 */
export async function createTasksFromRaw(
  list: RawTask[],
  tutorId: string,
  subject: Subject,
): Promise<CreateTasksResult> {
  const problems: string[] = [];
  const createdIds: string[] = [];

  for (let i = 0; i < list.length; i++) {
    const item = list[i];
    const statement = str(item.statement);
    if (!statement) {
      problems.push(`№${i + 1}: пропущена — нет statement`);
      continue;
    }
    const answerType: AnswerType =
      item.answer_type === "DETAILED" ? "DETAILED" : "SHORT";
    const answer = str(item.answer);
    if (answerType === "SHORT" && !answer) {
      problems.push(`№${i + 1}: пропущена — SHORT без answer`);
      continue;
    }
    const difficultyNum = Number(item.difficulty);
    const difficulty =
      Number.isInteger(difficultyNum) && difficultyNum >= 1 && difficultyNum <= 5
        ? difficultyNum
        : 3;
    const tags = Array.isArray(item.tags)
      ? item.tags.filter((t): t is string => typeof t === "string").slice(0, 20)
      : [];

    // topic_code → тема (кодификатор или своя; своя создаётся при необходимости)
    let topicId: string | null = null;
    const code = str(item.topic_code);
    if (code) {
      const ref = parseTopicCode(code);
      if (!ref) {
        problems.push(`№${i + 1}: тема «${code}» не распознана, задача без темы`);
      } else if ("customTitle" in ref) {
        const topic =
          (await prisma.topic.findFirst({
            where: { tutorId, title: ref.customTitle },
          })) ??
          (await prisma.topic.create({
            data: { title: ref.customTitle, tutorId, subject },
          }));
        topicId = topic.id;
      } else if ("generalTitle" in ref) {
        // Общая тема программы предмета: ищем только среди общих (tutorId
        // null) в рамках предмета репетитора, не создаём — если не нашлась,
        // откатываемся на «Другое» этого же предмета вместо того, чтобы
        // оставить задачу совсем без темы.
        const topic = await prisma.topic.findFirst({
          where: { tutorId: null, exam: null, subject, title: ref.generalTitle },
        });
        if (topic) {
          topicId = topic.id;
        } else {
          const other = await prisma.topic.findFirst({
            where: { tutorId: null, exam: null, subject, title: OTHER_TOPIC_TITLE },
          });
          if (other) topicId = other.id;
          else problems.push(`№${i + 1}: тема «${code}» не найдена, задача без темы`);
        }
      } else {
        const topic = await prisma.topic.findFirst({
          where: { exam: ref.exam, kimNumber: ref.kimNumber, tutorId: null },
        });
        if (topic) topicId = topic.id;
        else problems.push(`№${i + 1}: тема «${code}» не найдена, задача без темы`);
      }
    }

    const created = await prisma.task.create({
      data: {
        statement,
        answerType,
        answer,
        solution: str(item.solution),
        difficulty,
        source: str(item.source),
        tags,
        topicId,
        tutorId,
      },
      select: { id: true },
    });
    createdIds.push(created.id);
  }

  return { createdIds, problems };
}
