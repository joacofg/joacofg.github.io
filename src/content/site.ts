export const site = {
  name: 'Joaquin Gamboa',
  role: 'Software Engineer. Backend, AI and integrations.',
  location: 'Buenos Aires. EU citizen, no visa needed.',
  email: 'joaquinfernandezdegamboa@gmail.com',
  github: 'https://github.com/joacofg',
  linkedin: 'https://www.linkedin.com/in/joaquin-f-b154621b9/',
  nebulaRepo: 'https://github.com/joacofg/nebula.ai',
  cvPath: '/joaquin-gamboa-cv.pdf',
  darwin: { runs: 'millions of runs', workflows: 'hundreds of workflows', clients: 'hundreds of clients' },
  /** The public datasets Nebula's evaluation prompts come from, with their licences. */
  datasetCredits: {
    sets: [
      { name: 'Dolly', licence: 'CC BY-SA 3.0' },
      { name: 'GSM8K', licence: 'MIT' },
      { name: 'MBPP', licence: 'CC BY 4.0' },
    ],
    note: 'with Spanish machine translations',
  },
} as const;

/** One line for the footer: "Nebula's evaluation prompts: Dolly (CC BY-SA 3.0), GSM8K (MIT) and MBPP (CC BY 4.0), with Spanish machine translations." */
export function datasetCreditLine(): string {
  const sets = site.datasetCredits.sets.map(({ name, licence }) => `${name} (${licence})`);
  return `Nebula's evaluation prompts: ${sets.slice(0, -1).join(', ')} and ${sets.at(-1)}, ${site.datasetCredits.note}.`;
}

/** The page's description for search results and link previews: one sentence, first person. */
export const description =
  'I lead development of a workflow engine in production at Darwin AI and built an LLM router that sends each prompt to the cheapest model that can answer it.';

/** The `Person` structured data for the page at `url`. No telephone, by design. */
export function personJsonLd(url: string) {
  return {
    '@context': 'https://schema.org',
    '@type': 'Person',
    name: site.name,
    jobTitle: 'Software Engineer',
    url,
    email: site.email,
    sameAs: [site.github, site.linkedin],
    address: { '@type': 'PostalAddress', addressLocality: 'Buenos Aires', addressCountry: 'AR' },
    alumniOf: { '@type': 'CollegeOrUniversity', name: 'Universidad de Belgrano' },
    worksFor: { '@type': 'Organization', name: 'Darwin AI' },
  };
}

/** The page's sections, in page order, for the nav and the footer. */
export const SECTIONS = [
  { id: 'work', label: 'Work' },
  { id: 'projects', label: 'Projects' },
  { id: 'about', label: 'About' },
  { id: 'contact', label: 'Contact' },
] as const;
