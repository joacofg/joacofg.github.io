import { VirtualClock } from '../clock';
import { startRun } from './executor';
import { Outbox, wireOutbox } from './outbox';
import { buildWorkflow, type ScenarioId } from './scenario';
import type { Lead } from './types';
import { initialView, reduce, type RunRecord, type RunView } from './view';

/**
 * Plays one run of `scenario` to its end on the real engine, with its own
 * clock and outbox, until every fact is delivered, and returns what it
 * recorded. For the pictures of finished runs built at build time.
 */
export function playToEnd({ runId, scenario, lead }: { runId: string; scenario: ScenarioId; lead: Lead }): RunRecord {
  const workflow = buildWorkflow(scenario);
  let view: RunView = initialView(workflow);
  const clock = new VirtualClock();
  const outbox = new Outbox({ clock, emit: (e) => (view = reduce(view, e)) });
  outbox.start();
  const record = wireOutbox(outbox);
  startRun({
    workflow,
    lead,
    runId,
    clock,
    emit: (e) => {
      view = reduce(view, e);
      record(e);
    },
  });
  while (clock.next());
  return { runId, lead, scenario, view };
}
