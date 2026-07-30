"use client";

// Поток ИИ-импорта: загрузка → черновик (каждая задача редактируется,
// ненужные снимаются галочкой) → сохранение отмеченных через importTasksJson.
import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { aiExtract, type AiImportState } from "@/app/actions/ai-import";
import { importTasksJson, type ImportReport } from "@/app/actions/tasks";
import {
  AiDraftList,
  BulkTopicSelect,
  draftsToImportJson,
  type EditableDraft,
} from "@/components/ai-draft-list";

export function AiImportFlow({
  topicOptions,
  curriculumTopicOptions,
}: {
  topicOptions: { code: string; label: string }[];
  curriculumTopicOptions: { code: string; title: string; label: string }[];
}) {
  const [extractState, extractAction, extracting] = useActionState<
    AiImportState,
    FormData
  >(aiExtract, {});
  const [saveState, saveAction, saving] = useActionState<ImportReport, FormData>(
    importTasksJson,
    {},
  );

  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  // Необязательный override: если задан, подставляется всем задачам разом
  // (например, весь материал — один вариант ЕГЭ). Если пуст — у каждой
  // задачи берётся её собственная тема (см. draftsToImportJson).
  const [bulkTopicCode, setBulkTopicCode] = useState("");

  // Когда извлечение завершилось — раскладываем черновик в редактируемый список.
  useEffect(() => {
    if (extractState.drafts) {
      setDrafts(extractState.drafts.map((d) => ({ ...d, include: true })));
    }
  }, [extractState.drafts]);

  const patch = (i: number, upd: Partial<EditableDraft>) =>
    setDrafts((prev) => prev.map((d, j) => (j === i ? { ...d, ...upd } : d)));

  const selected = drafts.filter((d) => d.include);
  const saveJson = draftsToImportJson(drafts, curriculumTopicOptions, bulkTopicCode);

  return (
    <div className="space-y-6">
      {/* Шаг 1: загрузка */}
      <section className="window-card max-w-2xl p-6">
        <p className="eyebrow mb-4 text-muted">• Шаг 1 — материал</p>
        <form action={extractAction} className="space-y-4">
          <div>
            <label htmlFor="file" className="field-label">
              PDF, фото (JPEG/PNG/WEBP) или .txt (до 8 МБ)
            </label>
            <input
              id="file"
              name="file"
              type="file"
              accept=".pdf,.txt,.jpg,.jpeg,.png,.webp,application/pdf,text/plain,image/jpeg,image/png,image/webp"
              className="input"
            />
          </div>
          <p className="text-center text-xs text-muted">— или —</p>
          <div>
            <label htmlFor="text" className="field-label">
              Текст с задачами
            </label>
            <textarea
              id="text"
              name="text"
              rows={6}
              className="input text-sm"
              placeholder="Вставьте сюда условие домашней работы, варианта…"
            />
          </div>
          {extractState.error && (
            <p className="rounded-lg border-[1.5px] border-[#b3492f] bg-[#fbeae5] px-3 py-2 text-sm text-[#8f3a25]">
              {extractState.error}
            </p>
          )}
          <button
            type="submit"
            disabled={extracting}
            className="btn-pill bg-butter disabled:opacity-60"
          >
            {extracting ? "Модель читает материал…" : "Извлечь задачи"}
          </button>
        </form>
      </section>

      {/* Шаг 2: черновик на проверку */}
      {drafts.length > 0 && (
        <section className="window-card p-6">
          <p className="eyebrow mb-2 text-muted">
            • Шаг 2 — проверьте черновик ({drafts.length})
          </p>
          <p className="mb-4 text-sm text-muted">
            Исправьте ошибки распознавания, снимите галочки с лишних. Сохранится
            только отмеченное.
          </p>

          <AiDraftList
            drafts={drafts}
            onPatch={patch}
            curriculumTopicOptions={curriculumTopicOptions}
          />

          {/* Шаг 3: сохранение */}
          <form action={saveAction} className="mt-6 space-y-3">
            <div className="flex flex-wrap items-end gap-3">
              <BulkTopicSelect
                value={bulkTopicCode}
                onChange={setBulkTopicCode}
                topicOptions={topicOptions}
              />
              <input type="hidden" name="json" value={saveJson} />
              <button
                type="submit"
                disabled={saving || selected.length === 0}
                className="btn-pill bg-butter disabled:opacity-60"
              >
                {saving
                  ? "Сохраняем…"
                  : `Сохранить в банк (${selected.length})`}
              </button>
            </div>
            {saveState.error && (
              <p className="rounded-lg border-[1.5px] border-[#b3492f] bg-[#fbeae5] px-3 py-2 text-sm text-[#8f3a25]">
                {saveState.error}
              </p>
            )}
            {saveState.ok && (
              <div className="rounded-lg border-[1.5px] border-[#4d7a3a] bg-[#eef5e9] px-3 py-2 text-sm text-[#40662f]">
                <p>
                  Сохранено задач: <b>{saveState.created}</b>.{" "}
                  <Link href="/tutor/tasks" className="underline">
                    Открыть банк
                  </Link>
                </p>
                {saveState.problems && saveState.problems.length > 0 && (
                  <ul className="mt-1 list-disc pl-5 text-xs text-[#8f6a25]">
                    {saveState.problems.map((p, j) => (
                      <li key={j}>{p}</li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </form>
        </section>
      )}
    </div>
  );
}
