"use client";

// Редактор ИИ-черновика задач: одна карточка на задачу, ненужные снимаются
// галочкой. Используется двумя потоками — импортом в банк
// (app/tutor/tasks/ai-import/ai-import-flow.tsx) и импортом сразу в рабочий
// лист (app/tutor/worksheets/[id]/ai-panel.tsx).
import type { AiDraft } from "@/lib/ai-import";
import { renderMathHtml } from "@/lib/latex";

export type EditableDraft = AiDraft & { include: boolean };

/** Тема программы: заголовок ↔ код для topic_code. */
export type CurriculumTopicOption = { code: string; title: string; label: string };

function Preview({ text }: { text: string }) {
  return (
    <div
      className="rounded-lg border-[1.5px] border-dashed border-ink/30 bg-paper px-3 py-2 text-sm"
      dangerouslySetInnerHTML={{
        __html: text
          ? renderMathHtml(text)
          : '<span style="opacity:.4">Предпросмотр</span>',
      }}
    />
  );
}

export function AiDraftList({
  drafts,
  onPatch,
  curriculumTopicOptions,
}: {
  drafts: EditableDraft[];
  onPatch: (index: number, update: Partial<EditableDraft>) => void;
  curriculumTopicOptions: CurriculumTopicOption[];
}) {
  return (
    <ul className="space-y-5">
      {drafts.map((d, i) => (
        <li
          key={i}
          className={`rounded-lg border-[1.5px] border-ink/25 p-4 ${d.include ? "" : "opacity-45"}`}
        >
          <label className="mb-3 flex items-center gap-2 text-sm font-semibold">
            <input
              type="checkbox"
              checked={d.include}
              onChange={(e) => onPatch(i, { include: e.target.checked })}
              className="accent-[#46231a]"
            />
            Задача {i + 1}
          </label>

          <div className="grid gap-2 sm:grid-cols-2">
            <textarea
              rows={4}
              value={d.statement}
              onChange={(e) => onPatch(i, { statement: e.target.value })}
              className="input font-mono text-xs"
            />
            <Preview text={d.statement} />
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm">
            <select
              value={d.answer_type}
              onChange={(e) =>
                onPatch(i, {
                  answer_type: e.target.value as "SHORT" | "DETAILED",
                })
              }
              className="input w-auto py-1"
            >
              <option value="SHORT">Краткий</option>
              <option value="DETAILED">Развёрнутый</option>
            </select>
            <input
              value={d.answer ?? ""}
              onChange={(e) => onPatch(i, { answer: e.target.value || null })}
              className="input w-32 py-1"
              placeholder="Ответ"
            />
            <select
              value={d.difficulty}
              onChange={(e) => onPatch(i, { difficulty: Number(e.target.value) })}
              className="input w-auto py-1"
            >
              {[1, 2, 3, 4, 5].map((n) => (
                <option key={n} value={n}>
                  сложность {n}
                </option>
              ))}
            </select>
            <input
              value={d.tags.join(", ")}
              onChange={(e) =>
                onPatch(i, {
                  tags: e.target.value
                    .split(",")
                    .map((t) => t.trim())
                    .filter(Boolean),
                })
              }
              className="input min-w-40 flex-1 py-1"
              placeholder="теги через запятую"
            />
          </div>
          <div className="mt-2">
            <select
              value={d.topic}
              onChange={(e) => onPatch(i, { topic: e.target.value })}
              className="input w-auto py-1 text-sm"
              title="Тема по программе — так задачу можно будет найти при сборке рабочего листа"
            >
              {curriculumTopicOptions.map((t) => (
                <option key={t.code} value={t.title}>
                  {t.label}
                </option>
              ))}
            </select>
          </div>
          {d.answer_type === "SHORT" && !d.answer && (
            <p className="mt-1 text-xs text-[#8f3a25]">
              У краткой задачи нет ответа — заполните, иначе она будет пропущена
              при сохранении.
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Необязательный override: одна тема на все задачи разом. */
export function BulkTopicSelect({
  value,
  onChange,
  topicOptions,
}: {
  value: string;
  onChange: (code: string) => void;
  topicOptions: { code: string; label: string }[];
}) {
  return (
    <div>
      <label className="field-label">Тема для всех задач сразу (необязательно)</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="input w-72"
      >
        <option value="">Своя у каждой задачи (см. карточки выше)</option>
        {topicOptions.map((t) => (
          <option key={t.code} value={t.code}>
            {t.label}
          </option>
        ))}
      </select>
    </div>
  );
}

/**
 * Отмеченные задачи → JSON формата импорта (lib/task-import.ts).
 * Тема каждой задачи переводится в topic_code по точному совпадению
 * заголовка; bulkTopicCode, если задан, перекрывает её для всех.
 */
export function draftsToImportJson(
  drafts: EditableDraft[],
  curriculumTopicOptions: CurriculumTopicOption[],
  bulkTopicCode: string,
): string {
  const codeForTopic = (title: string): string | null =>
    curriculumTopicOptions.find((t) => t.title === title)?.code ?? null;

  return JSON.stringify(
    drafts
      .filter((d) => d.include)
      .map((d) => ({
        statement: d.statement,
        answer_type: d.answer_type,
        answer: d.answer,
        solution: d.solution,
        difficulty: d.difficulty,
        tags: d.tags,
        topic_code: bulkTopicCode || codeForTopic(d.topic),
      })),
  );
}
