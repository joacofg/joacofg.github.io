/**
 * What I work with, by area, for the Stack section. Taken from my CV's skills,
 * nothing added: names only, no levels or years.
 */
export type StackArea = { area: string; tools: string[] };

export const stack: StackArea[] = [
  { area: 'Languages', tools: ['TypeScript and Node.js', 'Python', 'SQL', 'Java'] },
  {
    area: 'Cloud and infrastructure',
    tools: [
      'AWS Lambda',
      'Step Functions',
      'SQS',
      'EventBridge Scheduler',
      'S3',
      'Serverless Framework',
      'Docker and Docker Compose',
      'GitHub Actions',
      'Prometheus metrics',
    ],
  },
  { area: 'Data', tools: ['PostgreSQL', 'MySQL', 'Qdrant (vector database)', 'data and metrics pipelines'] },
  {
    area: 'Frameworks and testing',
    tools: ['FastAPI', 'Pydantic', 'SQLAlchemy', 'Alembic', 'Next.js', 'React', 'Jest', 'Stryker (mutation testing)', 'pytest', 'Vitest'],
  },
  {
    area: 'Tooling',
    tools: [
      'Claude Code (agentic coding, daily)',
      'Git and GitHub',
      'n8n',
      'Zapier',
      'LangSmith',
      'OpenAI',
      'Gemini',
      'OpenRouter',
      'Ollama',
      'Hugging Face',
    ],
  },
];
