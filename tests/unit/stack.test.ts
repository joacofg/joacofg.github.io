import { expect, test } from 'vitest';
import { stack } from '../../src/content/stack';

test('five areas, in the order the section lists them', () => {
  expect(stack.map((s) => s.area)).toEqual(['Languages', 'Cloud and infrastructure', 'Data', 'Frameworks and testing', 'Tooling']);
});

test('every area names its tools, each once across the list', () => {
  const all = stack.flatMap((s) => s.tools);
  for (const { tools } of stack) expect(tools.length).toBeGreaterThan(0);
  expect(new Set(all).size).toBe(all.length);
});

test('tooling names Claude Code and how I use it', () => {
  expect(stack.find((s) => s.area === 'Tooling')!.tools).toContain('Claude Code (agentic coding, daily)');
});

test('the tools are plain names: no levels, years or ratings', () => {
  for (const tool of stack.flatMap((s) => s.tools)) expect(tool).not.toMatch(/\d+\s*(%|\/|years?|yrs?)|★|expert|beginner/i);
});
