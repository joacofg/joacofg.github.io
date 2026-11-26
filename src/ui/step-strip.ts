import type { StepKind, WorkflowDef } from '../engine/workflow/types';
import { formatEngineTime, type RunView, type StepView } from '../engine/workflow/view';
import { escapeHtml } from './html';

const KIND: Record<StepKind, string> = { trigger: 'Trigger', read: 'Read', write: 'Write' };

const STATUS: Record<StepView['status'], string> = {
  waiting: 'Waiting',
  running: 'Running',
  failed: 'Failed',
  retrying: 'Retrying',
  succeeded: 'Succeeded',
  not_run: 'Not run',
};

function marks(step: StepView): string {
  const n = step.attempts.length;
  if (n === 0) return '';
  const failed = step.attempts.filter((a) => !a.ok).length;
  const label = `${n} ${n === 1 ? 'attempt' : 'attempts'}${failed > 0 ? `, ${failed} failed` : ''}`;
  const each = step.attempts.map((a) => `<span data-mark="${a.ok ? 'ok' : 'fail'}"></span>`).join('');
  return `<span class="cell-marks" role="img" aria-label="${label}">${each}</span>`;
}

function note(step: StepView): string {
  const last = step.attempts.at(-1);
  if (!last) return '<span class="cell-note"></span>';
  const text = last.ok ? last.note : `Attempt ${step.attempts.length}: ${last.note}`;
  return `<span class="cell-note">${escapeHtml(text)}</span>`;
}

/** The step strip's cells for `view`: name, kind, status word, duration and attempt marks per step. */
export function renderSteps(view: RunView, workflow: WorkflowDef): string {
  const kinds = new Map(workflow.steps.map((s) => [s.id, s.kind]));
  return view.steps
    .map((step) => {
      const kind = kinds.get(step.id);
      const time = step.durationMs === undefined ? '' : `<span class="cell-time">${formatEngineTime(step.durationMs)}</span>`;
      return [
        `<li class="cell" data-step="${escapeHtml(step.id)}" data-status="${step.status}">`,
        `<span class="cell-bar" aria-hidden="true"></span>`,
        `<span class="cell-name">${escapeHtml(step.name)}</span>`,
        `<span class="cell-kind">${kind ? `${KIND[kind]}, ` : ''}${escapeHtml(step.app)}</span>`,
        `<span class="cell-status"><span class="cell-word">${STATUS[step.status]}</span>${time}${marks(step)}</span>`,
        note(step),
        `</li>`,
      ].join('');
    })
    .join('');
}
