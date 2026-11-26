import type { AttemptResult, Lead, StepDef, StepKind, WorkflowDef } from './types';

export type ScenarioId = 'rate_limit' | 'write_timeout' | 'none';

export const SCENARIOS: { id: ScenarioId; label: string }[] = [
  { id: 'rate_limit', label: 'rate limit' },
  { id: 'write_timeout', label: 'timeout on a write' },
  { id: 'none', label: 'none' },
];

/** Invented sample leads, one per run in this order. */
export const LEADS: Lead[] = [
  { name: 'Lucía M.', form: 'Test drive' },
  { name: 'Tomás R.', form: 'Trade-in quote' },
  { name: 'Valentina S.', form: 'Financing' },
  { name: 'Martín G.', form: 'Test drive' },
  { name: 'Camila F.', form: 'Service booking' },
  { name: 'Diego L.', form: 'Brochure request' },
];

const ok = (output: string, durationMs: number): AttemptResult => ({ ok: true, output, durationMs });

const step = (id: string, name: string, app: string, kind: StepKind, handler: StepDef['handler']): StepDef => ({
  id,
  name,
  app,
  kind,
  handler,
});

/** The send-template handler for each scenario; the other steps never fail. */
const SEND_TEMPLATE: Record<ScenarioId, StepDef['handler']> = {
  rate_limit: ({ attempt }) =>
    attempt <= 4 ? { ok: false, code: 'rate_limit', message: '429 rate limited', durationMs: 700 } : ok('Template sent', 700),
  write_timeout: () => ({ ok: false, code: 'timeout', message: 'timed out after 30 s', durationMs: 30_000 }),
  none: () => ok('Template sent', 700),
};

/** The "New lead to WhatsApp" workflow, with send-template scripted to fail as `scenario` says. */
export function buildWorkflow(scenario: ScenarioId): WorkflowDef {
  return {
    id: 'new-lead-to-whatsapp',
    name: 'New lead to WhatsApp',
    steps: [
      step('new-lead', 'New lead', 'Facebook Lead Ads', 'trigger', ({ lead }) => ok(`${lead.name}, ${lead.form}`, 400)),
      step('look-up-dealer', 'Look up dealer', 'HTTP request', 'read', () => ok('200 OK in 182 ms', 182)),
      step('create-contact', 'Create contact', 'HubSpot', 'write', () => ok('Contact created', 600)),
      step('send-template', 'Send template', 'WhatsApp', 'write', SEND_TEMPLATE[scenario]),
      step('update-lead-status', 'Update lead status', 'Postgres', 'write', () => ok('1 row updated', 500)),
    ],
  };
}
