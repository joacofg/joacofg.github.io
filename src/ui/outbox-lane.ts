import type { Fact } from '../engine/workflow/outbox';
import { formatEngineTime, type RunView } from '../engine/workflow/view';
import { escapeHtml } from './html';

/** A run fact in words: "Send template failed, retrying (attempt 1)". */
export function factInWords(fact: Fact, nameOf: (stepId: string) => string): string {
  switch (fact.kind) {
    case 'run.failed_retrying':
      return `${nameOf(fact.stepId ?? '')} failed, retrying (attempt ${fact.attempt})`;
    case 'run.failed':
      return `Run failed at ${nameOf(fact.stepId ?? '')}`;
    case 'run.succeeded':
      return 'Run succeeded';
  }
}

/**
 * The outbox lane for `view`: the workflow's health, then each run fact the
 * outbox recorded, queued until the dispatcher tick delivers it.
 */
export function renderLane(view: RunView): string {
  const nameOf = (stepId: string) => view.steps.find((s) => s.id === stepId)?.name ?? stepId;
  const health =
    view.health === 'failing'
      ? '<p class="lane-health" data-health="failing">Workflow failing</p>'
      : '<p class="lane-health" data-health="healthy">Workflow healthy</p>';
  const facts = view.outbox
    .map(({ fact, delivered }) => {
      const state = delivered ? 'Delivered' : `Queued at ${formatEngineTime(fact.at)}`;
      return `<li data-delivered="${delivered}" data-kind="${fact.kind}"><span class="lane-fact">${escapeHtml(factInWords(fact, nameOf))}</span><span class="lane-state">${state}</span></li>`;
    })
    .join('');
  const list = facts ? `<ol class="lane-facts">${facts}</ol>` : '<p class="lane-empty">No run facts yet.</p>';
  return health + list;
}
