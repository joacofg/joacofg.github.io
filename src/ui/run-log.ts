import { formatEngineTime, type RunView } from '../engine/workflow/view';
import { escapeHtml } from './html';

/** The run log's lines for `view`, each stamped with its engine time and the run it belongs to. */
export function renderLog(view: RunView): string {
  if (view.log.length === 0) return '<li class="log-empty">The log fills as the run plays.</li>';
  const run = escapeHtml(view.runId ?? '');
  return view.log
    .map(
      (line) =>
        `<li data-run="${run}" data-tone="${line.tone}"><span class="log-time">${formatEngineTime(line.at)}</span><span class="log-text">${escapeHtml(line.text)}</span></li>`,
    )
    .join('');
}
