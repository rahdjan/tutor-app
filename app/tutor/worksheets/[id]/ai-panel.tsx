"use client";

// ИИ-импорт прямо в рабочий лист: фотографируем страницы → модель собирает
// черновик → репетитор проверяет → задачи создаются в банке и сразу дописываются
// в конец этого листа.
import { useActionState, useEffect, useMemo, useRef, useState } from "react";
import { aiExtract, type AiImportState } from "@/app/actions/ai-import";
import {
  importTasksToWorksheet,
  type SheetImportState,
} from "@/app/actions/worksheets";
import {
  AiDraftList,
  BulkTopicSelect,
  draftsToImportJson,
  type CurriculumTopicOption,
  type EditableDraft,
} from "@/components/ai-draft-list";
import { compressImages } from "@/lib/image-compress";
import { ErrorNote } from "./controls";

/** Столько же, сколько принимает aiExtract (app/actions/ai-import.ts). */
const MAX_PHOTOS = 5;
/** С запасом к серверным 4 МБ: там же едут поля формы. */
const MAX_TOTAL = 3.5 * 1024 * 1024;
/** Страница A4 при 1600 px по длинной стороне ≈ 190 dpi — текст читается. */
const PHOTO_OPTS = { maxSide: 1600, quality: 0.8 };

function formatSize(bytes: number): string {
  return `${(bytes / (1024 * 1024)).toFixed(1)} МБ`;
}

export function AiSheetPanel({
  worksheetId,
  topicOptions,
  curriculumTopicOptions,
}: {
  worksheetId: string;
  topicOptions: { code: string; label: string }[];
  curriculumTopicOptions: CurriculumTopicOption[];
}) {
  const [extractState, extractAction, extracting] = useActionState<
    AiImportState,
    FormData
  >(aiExtract, {});
  const [saveState, saveAction, saving] = useActionState<
    SheetImportState,
    FormData
  >(importTasksToWorksheet, {});

  const [photos, setPhotos] = useState<File[]>([]);
  const [compressing, setCompressing] = useState(false);
  const [drafts, setDrafts] = useState<EditableDraft[]>([]);
  const [bulkTopicCode, setBulkTopicCode] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);

  // photos → FileList скрытого инпута, чтобы <form action> отправил файлы
  // обычным способом. `extracting` в зависимостях не случайно: React 19 после
  // каждого action сбрасывает неуправляемую форму, и после неудачной попытки
  // FileList нужно вернуть на место — иначе повтор молча отправит пустоту.
  useEffect(() => {
    const input = fileRef.current;
    if (!input) return;
    const dt = new DataTransfer();
    for (const file of photos) dt.items.add(file);
    input.files = dt.files;
  }, [photos, extracting]);

  // Реакция на результат action — подстройка состояния на рендере, а не в
  // эффекте: так React обрабатывает её до отрисовки, без лишнего прохода
  // (https://react.dev/learn/you-might-not-need-an-effect).
  // Сравниваем весь объект состояния: .ok/.drafts остаются выставленными
  // навсегда, и на втором вызове проверка по полю уже не сработала бы.
  const [lastExtract, setLastExtract] = useState(extractState);
  if (lastExtract !== extractState) {
    setLastExtract(extractState);
    // Черновик приехал — раскладываем в редактируемый список, фото отпускаем.
    if (extractState.drafts) {
      setDrafts(extractState.drafts.map((d) => ({ ...d, include: true })));
      setPhotos([]);
    }
  }

  const [lastSave, setLastSave] = useState(saveState);
  if (lastSave !== saveState) {
    setLastSave(saveState);
    // Сохранили — список задач листа уже перерисован через revalidatePath.
    if (saveState.ok) {
      setDrafts([]);
      setBulkTopicCode("");
    }
  }

  const previews = useMemo(
    () => photos.map((file) => URL.createObjectURL(file)),
    [photos],
  );
  useEffect(
    () => () => previews.forEach((url) => URL.revokeObjectURL(url)),
    [previews],
  );

  async function pick(e: React.ChangeEvent<HTMLInputElement>) {
    const input = e.currentTarget; // до await: currentTarget живёт только в обработчике
    const picked = Array.from(input.files ?? []);
    input.value = ""; // чтобы то же фото можно было выбрать повторно
    if (picked.length === 0) return;
    setCompressing(true);
    try {
      const small = await compressImages(picked, PHOTO_OPTS);
      setPhotos((prev) => [...prev, ...small].slice(0, MAX_PHOTOS));
    } finally {
      setCompressing(false);
    }
  }

  const totalSize = photos.reduce((sum, file) => sum + file.size, 0);
  const tooBig = totalSize > MAX_TOTAL;
  const selected = drafts.filter((d) => d.include);
  const saveJson = draftsToImportJson(drafts, curriculumTopicOptions, bulkTopicCode);

  return (
    <details>
      <summary className="eyebrow cursor-pointer text-muted">
        • Сфотографировать страницу — ИИ добавит задачи в лист
      </summary>

      <div className="mt-4 space-y-5">
        <p className="max-w-2xl text-sm text-muted">
          Снимите страницу учебника или варианта — модель соберёт черновик задач.{" "}
          <b className="text-ink">
            Модель может ошибаться: проверьте каждую задачу перед добавлением.
          </b>{" "}
          В лист попадёт только то, что вы отметите; задачи заодно сохранятся в
          банк.
        </p>

        {/* Шаг 1: фотографии */}
        <form action={extractAction} className="space-y-3">
          {/* Единственный инпут с name — его FileList и уедет на сервер */}
          <input ref={fileRef} type="file" name="file" multiple className="hidden" />

          <div className="flex flex-wrap items-center gap-2">
            {/* Два пикера, а не один с capture+multiple: на iOS Safari capture
                на multiple-инпуте принудительно открывает камеру и полностью
                отключает выбор нескольких файлов из галереи. */}
            <label className="btn-pill bg-paper cursor-pointer">
              📷 Снять камерой
              <input
                type="file"
                accept="image/*"
                capture="environment"
                onChange={pick}
                className="sr-only"
              />
            </label>
            <label className="btn-pill bg-paper cursor-pointer">
              🖼 Выбрать фото
              <input
                type="file"
                multiple
                accept="image/jpeg,image/png,image/webp"
                onChange={pick}
                className="sr-only"
              />
            </label>
            {photos.length > 0 && (
              <span className="text-xs text-muted">
                {photos.length} из {MAX_PHOTOS} · {formatSize(totalSize)}
              </span>
            )}
          </div>

          {photos.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {photos.map((file, i) => (
                <li key={i} className="relative">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previews[i]}
                    alt={`Страница ${i + 1}`}
                    className="h-24 w-20 rounded-lg border-[1.5px] border-ink/25 object-cover"
                  />
                  <button
                    type="button"
                    onClick={() => setPhotos((prev) => prev.filter((_, j) => j !== i))}
                    title="Убрать фото"
                    className="absolute -top-1.5 -right-1.5 rounded-full border-[1.5px] border-ink/30 bg-paper px-1.5 text-xs"
                  >
                    ✕
                  </button>
                  <span className="mt-0.5 block text-center text-[10px] text-muted">
                    {i + 1}
                  </span>
                </li>
              ))}
            </ul>
          )}

          {photos.length >= MAX_PHOTOS && (
            <p className="text-xs text-muted">
              Больше {MAX_PHOTOS} страниц за раз модель не разберёт — добавьте эти,
              потом сфотографируйте остальные.
            </p>
          )}
          {tooBig && (
            <ErrorNote
              text={`Фото вместе весят ${formatSize(totalSize)} — уберите лишние, за раз проходит до ${formatSize(MAX_TOTAL)}.`}
            />
          )}
          <ErrorNote text={extractState.error} />

          <div className="flex flex-wrap items-center gap-3">
            <button
              type="submit"
              disabled={extracting || compressing || photos.length === 0 || tooBig}
              className="btn-pill bg-butter disabled:opacity-60"
            >
              {compressing
                ? "Сжимаем фото…"
                : extracting
                  ? "Модель читает страницы…"
                  : `Распознать задачи (${photos.length})`}
            </button>
            {extracting && (
              <span className="text-xs text-muted">
                Это занимает 10–40 секунд — не закрывайте страницу.
              </span>
            )}
          </div>
        </form>

        {/* Заметка об успехе — вне блока черновика: он размонтируется при очистке */}
        <ErrorNote text={saveState.error} />
        {saveState.ok && (
          <div className="rounded-lg border-[1.5px] border-[#4d7a3a] bg-[#eef5e9] px-3 py-2 text-sm text-[#40662f]">
            <p>
              Добавлено в лист: <b>{saveState.added}</b> ✓{" "}
              {saveState.added === saveState.created
                ? "Задачи заодно сохранены в банк."
                : `Ещё ${(saveState.created ?? 0) - (saveState.added ?? 0)} задач(и) сохранены в банк, но в лист не попали — добавьте их справа.`}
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

        {/* Шаг 2: черновик на проверку */}
        {drafts.length > 0 && (
          <div className="border-t-[1.5px] border-ink/15 pt-5">
            <p className="eyebrow mb-2 text-muted">
              • Проверьте черновик ({drafts.length})
            </p>
            <p className="mb-4 text-sm text-muted">
              Исправьте ошибки распознавания, снимите галочки с лишних. В лист
              добавится только отмеченное.
            </p>

            <AiDraftList
              drafts={drafts}
              onPatch={(i, upd) =>
                setDrafts((prev) => prev.map((d, j) => (j === i ? { ...d, ...upd } : d)))
              }
              curriculumTopicOptions={curriculumTopicOptions}
            />

            <form action={saveAction} className="mt-6 flex flex-wrap items-end gap-3">
              <input type="hidden" name="worksheetId" value={worksheetId} />
              <input type="hidden" name="json" value={saveJson} />
              <BulkTopicSelect
                value={bulkTopicCode}
                onChange={setBulkTopicCode}
                topicOptions={topicOptions}
              />
              <button
                type="submit"
                disabled={saving || selected.length === 0}
                className="btn-pill bg-butter disabled:opacity-60"
              >
                {saving ? "Добавляем…" : `Добавить в лист (${selected.length})`}
              </button>
              <button
                type="button"
                onClick={() => setDrafts([])}
                className="btn-pill bg-paper text-sm"
              >
                Отбросить черновик
              </button>
            </form>
          </div>
        )}
      </div>
    </details>
  );
}
