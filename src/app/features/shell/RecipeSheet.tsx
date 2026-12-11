// The Cleaning Recipe sheet (docs/ux/03 section 5): the steps, a name, save (IndexedDB), export `.mise.json`, copy Power
// Query M, import, and the saved list. Nothing here leaves the device.
import { useId, useRef, useState } from 'react';
import { parseRecipeJson, type Recipe } from '../../../contracts/recipe.ts';
import { emitRecipeM } from '../../../gen/m/index.ts';
import { useLocale, type MessageKey } from '../../../locales/index.ts';
import { Sheet } from '../../../ui/components/Sheet.tsx';
import { stepCount } from '../clean/CleanView.tsx';
import { slug } from '../../store/session.ts';
import { useActions, useSession } from '../../store/store.tsx';
import { copyText, downloadBlob } from './download.ts';

export function RecipeSheet({ onClose }: { onClose(): void }) {
  const { t } = useLocale();
  const s = useSession();
  const actions = useActions();
  const recipe: Recipe | null = s.stage === 'cleaned' ? s.recipe : null;
  const [name, setName] = useState(recipe?.name ?? '');
  const [status, setStatus] = useState('');
  const [confirm, setConfirm] = useState<string | null>(null);
  const importRef = useRef<HTMLInputElement>(null);
  const nameId = useId();

  const save = async () => {
    const saved = await actions.saveRecipe(name);
    if (saved) setStatus(t('recipe.saved'));
  };
  const exportFile = () => {
    if (!recipe) return;
    const named = { ...recipe, name: name.trim() || recipe.name };
    downloadBlob(
      `${slug(named.name)}.mise.json`,
      JSON.stringify(named, null, 2),
      'application/json',
    );
  };
  const copyM = async () => {
    if (!recipe) return;
    try {
      setStatus((await copyText(emitRecipeM(recipe))) ? t('recipe.copiedM') : t('recipe.mError'));
    } catch {
      setStatus(t('recipe.mError'));
    }
  };
  const importFile = async (file: File) => {
    const r = parseRecipeJson(await file.text());
    if (r.ok) {
      await actions.importRecipe(r.recipe);
      setStatus(t('recipe.import.ok', { name: r.recipe.name }));
    } else setStatus(t('recipe.import.bad', { reason: r.message }));
  };

  return (
    <Sheet
      title={t('recipe.title')}
      closeLabel={t('recipe.close')}
      onClose={onClose}
      footer={
        recipe ? (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => void save()}
            data-autofocus
          >
            {t('recipe.save')}
          </button>
        ) : undefined
      }
    >
      <p>{t('recipe.intro')}</p>
      <p role="status" aria-live="polite">
        {status}
      </p>
      {recipe ? (
        <>
          <div className="field">
            <label className="label" htmlFor={nameId}>
              {t('recipe.name')}
            </label>
            <input
              id={nameId}
              className="input"
              value={name}
              maxLength={120}
              onChange={(e) => setName(e.target.value)}
            />
            <span className="field-hint">{t('recipe.saved')}</span>
          </div>
          <h3>{t('recipe.steps')}</h3>
          {recipe.steps.length === 0 ? (
            <p className="text-secondary">{t('recipe.noSteps')}</p>
          ) : (
            <ol className="steps-list">
              {recipe.steps.map((step) => (
                <li key={step.id}>
                  {t(`clean.step.${step.op}` as MessageKey, {
                    n: stepCount(step),
                    column: 'column' in step ? step.column : '',
                    type: step.op === 'cast' ? step.to : '',
                  })}
                </li>
              ))}
            </ol>
          )}
          <div className="row">
            <button type="button" className="btn btn-secondary" onClick={exportFile}>
              {t('recipe.export')}
            </button>
            <button type="button" className="btn btn-secondary" onClick={() => void copyM()}>
              {t('recipe.copyM')}
            </button>
          </div>
        </>
      ) : (
        <p className="text-secondary">{t('recipe.noClean')}</p>
      )}

      <div>
        <input
          ref={importRef}
          type="file"
          accept=".json,application/json"
          className="visually-hidden"
          tabIndex={-1}
          aria-label={t('recipe.import')}
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
        <button
          type="button"
          className="btn btn-secondary"
          onClick={() => importRef.current?.click()}
        >
          {t('recipe.import')}
        </button>
      </div>

      <h3>{t('recipe.saved.title')}</h3>
      {s.recipes.length === 0 ? (
        <p className="text-secondary">{t('recipe.empty')}</p>
      ) : (
        <ul className="file-list">
          {s.recipes.map((r) => (
            <li key={r.id} className="card file-row">
              <p translate="no">{r.name}</p>
              {confirm === r.id ? (
                <span className="row">
                  <span>{t('recipe.delete.confirm', { name: r.name })}</span>
                  <button
                    type="button"
                    className="btn btn-danger"
                    onClick={() => void actions.deleteRecipe(r.id).then(() => setConfirm(null))}
                  >
                    {t('recipe.delete.yes')}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => setConfirm(r.id)}
                >
                  {t('recipe.delete')}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </Sheet>
  );
}
