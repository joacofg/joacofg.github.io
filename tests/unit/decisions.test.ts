import { describe, expect, test } from 'vitest';
import { REJECTED_LABEL, alsoShipped, decisions, rejectedLabel, work, type Decision } from '../../src/content/decisions';
import { site } from '../../src/content/site';

/**
 * The shapes of an internal name: a decision-record number or a snake_case,
 * table-like identifier. Real names are checked outside this repository.
 */
const INTERNAL = /ADR-?\d|\b[a-z]+_[a-z][a-z_]*\b/;
/**
 * A count in digits: a number before a count word, a number with thousands
 * separators, or one with a k or M suffix. Darwin's figures are words only.
 */
const DIGIT_COUNT = /\b\d[\d,.]*\+?\s*(?:runs?|workflows?|flows?|executions?|clients?|accounts?)\b|\b\d{1,3}(?:,\d{3})+\b|\b\d+(?:\.\d+)?[kKmM]\+?(?![a-z])/;

/** Every string a decision shows, with where it comes from. */
function strings(d: Decision): [string, string][] {
  return [
    ['title', d.title],
    ['summary', d.summary],
    ['problem', d.problem],
    ...d.rejected.flatMap(({ option, why }): [string, string][] => [
      ['rejected', option],
      ['rejected', why],
    ]),
    ['chose', d.chose],
    ['result', d.result],
    ...(d.picture.kind === 'shot' ? ([['picture', d.picture.alt]] as [string, string][]) : []),
  ];
}

describe('the four decisions', () => {
  test('are the four from the spec, in its order, with the fixed titles', () => {
    expect(decisions.map((d) => d.title)).toEqual([
      'Which failures are safe to retry',
      'Telling people a workflow is failing',
      "Where a trigger's credentials live",
      'A race on a per-account cap',
    ]);
    expect(new Set(decisions.map((d) => d.id)).size).toBe(4);
  });

  test('every title is 40 characters or fewer', () => {
    for (const d of decisions) expect(d.title.length, d.title).toBeLessThanOrEqual(40);
  });

  test('each lists two to four options with why each does not fit, and a non-empty problem, choice and result', () => {
    for (const d of decisions) {
      expect(d.rejected.length, d.id).toBeGreaterThanOrEqual(2);
      expect(d.rejected.length, d.id).toBeLessThanOrEqual(4);
      for (const { option, why } of d.rejected) {
        expect(option.trim(), d.id).not.toBe('');
        expect(why.trim(), d.id).not.toBe('');
      }
      expect(d.problem.trim(), d.id).not.toBe('');
      expect(d.chose.trim(), d.id).not.toBe('');
      expect(d.result.trim(), d.id).not.toBe('');
    }
  });

  test('each has a picture: for now an interface fragment, one of its own', () => {
    const pictures = decisions.map((d) => d.picture);
    expect(pictures.map((p) => p.kind)).toEqual(['fragment', 'fragment', 'fragment', 'fragment']);
    expect(pictures.map((p) => (p.kind === 'fragment' ? p.id : p.src))).toEqual([
      'retry-policy',
      'signed-event',
      'connection',
      'race',
    ]);
  });

  test('no string has the shape of an internal name, a decision record or a count in digits', () => {
    const all = [...decisions.flatMap(strings).map(([, s]) => s), ...alsoShipped];
    for (const s of all) {
      expect(s).not.toMatch(INTERNAL);
      expect(s).not.toMatch(DIGIT_COUNT);
    }
  });

  test('the checks catch what they are for', () => {
    expect('the orders_line_item table').toMatch(INTERNAL);
    expect('as ADR-1234 records').toMatch(INTERNAL);
    // Joined at run time, so the repository's guard does not read the fixture as a real count.
    expect(['123', 'runs a day'].join(' ')).toMatch(DIGIT_COUNT);
    expect('1,234,567 so far').toMatch(DIGIT_COUNT);
    expect('12k+ of them').toMatch(DIGIT_COUNT);
    expect('about 1 s, 4 s and 16 s, then 15 min').not.toMatch(DIGIT_COUNT);
  });

  test('no decision says he created or built the engine from scratch', () => {
    for (const [, s] of decisions.flatMap(strings)) expect(s).not.toMatch(/\bcreated\b|from scratch/i);
  });
});

describe('the rest of the section', () => {
  test('the paragraph: he leads development of the engine that replaced three tools, what is true today, a teammate started the core, the figures in words', () => {
    expect(work.intro).toBe(
      `I lead development of Darwin Workflows, the in-house automation engine that replaced Zapier, n8n and Albato at Darwin AI. Every new account runs on Workflows. A teammate started its core; I own its backlog and ship its features. It now carries ${site.darwin.runs} across ${site.darwin.workflows}.`,
    );
    expect(work.intro).not.toMatch(/\bcreated\b/i);
  });

  test('the fixed heading, earlier chapter and stack line', () => {
    expect(work.heading).toBe('The engine I lead.');
    expect(work.earlier).toBe(
      "Before that I was technical lead of a team of 10, building the most complex integrations and the audits and feedback loops behind our AI agents' quality.",
    );
    expect(work.stack).toBe('TypeScript, Node.js, AWS Lambda, Step Functions, PostgreSQL, SQS, EventBridge Scheduler, S3.');
  });

  test('also shipped: the four other things from the spec, without the trigger decision 3 already tells', () => {
    expect(alsoShipped).toHaveLength(4);
    for (const thing of ['mTLS', 'S3', 'run history', 'wire-contract test']) {
      expect(alsoShipped.some((s) => s.includes(thing)), thing).toBe(true);
    }
    expect(alsoShipped.join(' ')).not.toContain('Lead Ads');
  });
});

describe('the wording the sources hold up', () => {
  const byId = (id: string) => decisions.find((d) => d.id === id)!;

  test('decision 1 describes what a transient failure does now, and states both costs it accepts', () => {
    const { result } = byId('retries');
    expect(result.startsWith('A transient failure now heals inside its own run')).toBe(true);
    expect(result).toContain('stays failed');
    expect(result).toMatch(/write twice/);
  });

  test('decision 2: receivers must dedupe, and people can change their routing', () => {
    const { result } = byId('failure-events');
    expect(result).toContain('can change their routing without an engine deploy');
    expect(result).toContain('receivers must dedupe');
  });

  test('decision 4: the lock covers the count a delete reports, not a check that refuses it', () => {
    const { chose } = byId('cap-race');
    expect(chose).toContain('the number a delete reports as moved back to the top');
    expect(chose).not.toContain('check before a delete');
  });
});

describe('the label of each list', () => {
  test('decisions 1 to 3 list what I rejected; decision 4 says why the simpler tools do not fit', () => {
    expect(decisions.map(rejectedLabel)).toEqual([REJECTED_LABEL, REJECTED_LABEL, REJECTED_LABEL, 'Why not something simpler']);
    expect(REJECTED_LABEL).toBe('What I rejected');
  });

  test('decision 4 never says or implies the options were weighed and turned down', () => {
    const race = decisions.find((d) => d.id === 'cap-race')!;
    const text = [race.problem, ...race.rejected.flatMap((r) => [r.option, r.why]), race.chose, race.result].join(' ');
    expect(text).not.toMatch(/reject|consider|weigh|instead of|I chose/i);
  });
});

describe('the summary', () => {
  test('every decision reads at a glance: two sentences, at most 40 words, in my words', () => {
    for (const d of decisions) {
      const sentences = d.summary.split(/(?<=[.!?])\s+/);
      expect(sentences.length, d.id).toBeLessThanOrEqual(2);
      expect(d.summary.split(/\s+/).length, d.id).toBeLessThanOrEqual(40);
      expect(d.summary, d.id).toMatch(/[.]$/);
    }
  });

  test('says something the title does not: never a repeat of it', () => {
    for (const d of decisions) expect(d.summary.toLowerCase()).not.toContain(d.title.toLowerCase());
  });
});
