import { expect, test } from 'vitest';
import { site } from '../../src/content/site';

test('darwin figures are words, never digits', () => {
  for (const v of Object.values(site.darwin)) expect(v).not.toMatch(/\d/);
});

test('no phone number in site content', () => {
  expect(JSON.stringify(site)).not.toMatch(/\+?\d[\d\s-]{8,}/);
});

test('the description is one first-person sentence under 160 characters, with no Darwin figure in digits', async () => {
  const { description } = await import('../../src/content/site');
  expect(description).toMatch(/^I [^.]+\.$/);
  expect(description.length).toBeLessThan(160);
  expect(description).not.toMatch(/\d/);
});

test('the Person structured data says who he is and has no telephone', async () => {
  const { personJsonLd } = await import('../../src/content/site');
  const person = personJsonLd('https://joacofg.github.io/');
  expect(person).toEqual({
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: 'Joaquin Gamboa',
    jobTitle: 'Software Engineer',
    url: 'https://joacofg.github.io/',
    email: site.email,
    sameAs: [site.github, site.linkedin],
    address: { '@type': 'PostalAddress', addressLocality: 'Buenos Aires', addressCountry: 'AR' },
    alumniOf: { '@type': 'CollegeOrUniversity', name: 'Universidad de Belgrano' },
    worksFor: { '@type': 'Organization', name: 'Darwin AI' },
  });
  expect(JSON.stringify(person)).not.toMatch(/telephone|\+\d/i);
});

test('the dataset credits name each set with its licence, in one line', async () => {
  const { datasetCreditLine } = await import('../../src/content/site');
  expect(datasetCreditLine()).toBe(
    "Nebula's evaluation prompts: Dolly (CC BY-SA 3.0), GSM8K (MIT) and MBPP (CC BY 4.0), with Spanish machine translations.",
  );
});
