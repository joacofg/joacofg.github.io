import { site } from './site';

/**
 * The Work section: Darwin Workflows told as four engineering decisions. The
 * first three follow the decision records I wrote; the fourth follows the
 * commit that closed the race. Every sentence is written here, in my words, at
 * one level above the internals.
 */

/** The interface fragments built in HTML, one per decision (src/ui/work-fragments.ts). */
export type FragmentId = 'retry-policy' | 'signed-event' | 'connection' | 'race';

export type Decision = {
  id: string;
  title: string;
  /** What I chose and why it holds, in two or three lines: all a decision shows until the visitor opens it. */
  summary: string;
  problem: string;
  /** The options the list holds, each with why it does not fit. */
  rejected: { option: string; why: string }[];
  /** The list's label, when it is not what I rejected. */
  rejectedLabel?: string;
  chose: string;
  result: string;
  /** A real capture (`src` is its file name in src/assets/shots/) or an interface fragment. */
  picture: { kind: 'shot'; src: string; alt: string } | { kind: 'fragment'; id: FragmentId };
};

/** The label of a decision's list unless the decision names its own. */
export const REJECTED_LABEL = 'What I rejected';

export const rejectedLabel = (d: Decision): string => d.rejectedLabel ?? REJECTED_LABEL;

export const work = {
  heading: 'The engine I lead.',
  intro: `I lead development of Darwin Workflows, the in-house automation engine that replaced Zapier, n8n and Albato at Darwin AI. Every new account runs on Workflows. A teammate started its core; I own its backlog and ship its features. It now carries ${site.darwin.runs} across ${site.darwin.workflows}.`,
  earlier:
    "Before that I was technical lead of a team of 10, building the most complex integrations and the audits and feedback loops behind our AI agents' quality.",
  stack: 'TypeScript, Node.js, AWS Lambda, Step Functions, PostgreSQL, SQS, EventBridge Scheduler, S3.',
} as const;

export const decisions: Decision[] = [
  {
    id: 'retries',
    title: 'Which failures are safe to retry',
    summary:
      'Only transient failures are retried, and a write only when the failure proves nothing took effect. The failed step re-runs inside its own execution, so nothing before it repeats.',
    problem:
      'A failed step ended its run. One server error from a CRM or a forty-minute provider outage was enough: someone had to find the run and reprocess it by hand.',
    rejected: [
      {
        option: 'A retry setting on every step',
        why: 'Hundreds of flows were being migrated by hand, and nobody would fill it in.',
      },
      {
        option: 'A sweep that restarts failed runs',
        why: 'Every restart is a second run with its own record and its own copy of the configuration, and the sweep needs new infrastructure to schedule it.',
      },
      {
        option: 'Waiting inside the function',
        why: "The function's timeout caps the wait, and the state machine is there so that no code sits waiting.",
      },
      {
        option: 'Replaying the run from the trigger',
        why: 'It repeats every step that already succeeded, and a repeated write is a duplicate.',
      },
    ],
    chose:
      'Every failure carries a class, and only an allowlist of transient classes is retried, so nothing is configured per step. A read retries any transient failure. A write retries only on a failure that proves nothing took effect, such as a rate limit or a server that could not be reached; a timeout or a 5xx can arrive after the server acted, so the write stops there. Retries come in two layers: micro-retries seconds apart, then replays minutes later, inside the same execution, that re-run only the failed step.',
    result:
      'A transient failure now heals inside its own run: one record, one history, and the steps before the failure are not repeated. The price I accepted has two sides. A write that failed after it landed stays failed, even when a retry would have worked; idempotency keys are what would let it retry. And a rate limit is still retried on a write, so a step that had already written before the provider throttled it can write twice.',
    picture: { kind: 'fragment', id: 'retry-policy' },
  },
  {
    id: 'failure-events',
    title: 'Telling people a workflow is failing',
    summary:
      "The engine records each fact in an outbox and delivers it as a signed event, in order, at least once. Only a terminal failure marks a workflow as failing; who hears about it is the receiver's call.",
    problem: "Nobody watches a workflow's run history, so support heard that a workflow was failing from the customer.",
    rejected: [
      {
        option: 'An hourly Slack digest inside the engine',
        why: 'It ties the engine to a chat tool, to who owns each workflow and to escalation rules that operations changes every week.',
      },
      {
        option: 'Posting the event where the failure is recorded',
        why: 'An event is lost whenever the receiver is down, and nothing keeps the order.',
      },
      {
        option: 'A message bus',
        why: 'A new service and its permissions, for a stream with one consumer.',
      },
      {
        option: 'Alerting on the first failed attempt',
        why: 'It pages people for failures the replay heals by itself.',
      },
    ],
    chose:
      "The engine writes one record per fact to an outbox, and a dispatcher delivers them as signed events (HMAC-SHA256), one at a time, in order, at least once. A failure that is still being retried is a fact, not an alert: only a terminal failure marks a workflow as failing. Who hears about it, where and how urgently is the receiver's decision.",
    result:
      "The engine never posts to chat or looks up an owner, so the people who handle failures can change their routing without an engine deploy. Delivery is at least once, so receivers must dedupe on the event's id.",
    picture: { kind: 'fragment', id: 'signed-event' },
  },
  {
    id: 'connections',
    title: "Where a trigger's credentials live",
    summary:
      'Connections the engine calls itself live in its own database, their tokens encrypted at rest and never sent to the interface. That is what let Facebook Lead Ads ship as a native trigger.',
    problem:
      'Workflow apps connect through a third-party connector platform, which holds their credentials. A native Facebook Lead Ads trigger needs the engine to call Facebook itself: subscribe a page, fetch each lead.',
    rejected: [
      {
        option: 'Keeping every connection on the connector platform',
        why: 'It has no Lead Ads trigger to build on.',
      },
      {
        option: "Reusing another service's Facebook connection",
        why: "Its tokens belong to ad accounts, a different product with different scopes, and using them means reaching into another service's tables.",
      },
    ],
    chose:
      'Connections the engine calls itself live in its own database: one generic record per connection, with its provider, scopes, status and token, and each provider adds its own resources beside it, such as the pages a connection subscribes. Tokens are encrypted at rest with AES-256-GCM under a key that can be rotated, and they never leave the engine: the interface only receives summaries.',
    result:
      'Facebook Lead Ads shipped as a native trigger, with the engine subscribing pages and fetching leads itself. The cost I accepted: Facebook tokens now live in two services, for two products, so someone who connects both signs in twice.',
    picture: { kind: 'fragment', id: 'connection' },
  },
  {
    id: 'cap-race',
    title: 'A race on a per-account cap',
    summary:
      'Two requests could both count forty-nine folders and both insert. Every folder write now takes an advisory lock keyed to the account, so they run in turn and the second is refused.',
    problem:
      "An account can keep at most fifty folders of workflows. Adding one counted the account's folders and then inserted, so two requests arriving together could both count forty-nine and both insert.",
    rejectedLabel: 'Why not something simpler',
    rejected: [
      {
        option: 'A database constraint',
        why: "A unique index guards one name and a check constraint sees one row, so neither can count an account's folders.",
      },
      {
        option: "Locking the account's folder rows",
        why: 'The row being added does not exist yet, and an account with no folders has no rows to lock.',
      },
      {
        option: 'Serializable isolation',
        why: 'Postgres would abort one of the two transactions, and every caller would need a retry loop.',
      },
    ],
    chose:
      'Every folder write (add, rename, move, delete) takes a Postgres advisory lock keyed to the account as its first statement, held until its transaction ends. Writes for one account run one after another, so the count, the add-by-name during a move and the number a delete reports as moved back to the top all see each other.',
    result:
      'Two requests arriving together are now served in turn: the second waits, counts fifty and is refused. Writes for different accounts never wait for each other. A test pins the lock as the first statement of every folder write.',
    picture: { kind: 'fragment', id: 'race' },
  },
];

export const alsoShipped: string[] = [
  'An HTTP step with fixed egress IPs and mTLS client certificates',
  'Step outputs of any size, offloaded to S3',
  'A paged, searchable run history',
  'A wire-contract test that guards the schemas the engine and its interface share',
];
