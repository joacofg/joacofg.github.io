import type { RouterData } from '../engine/router/cascade';

/**
 * The replay data, loaded on demand: a dynamic import, so the page requests
 * it only when the router is chosen. The one place the JSON is typed.
 */
export async function loadRouterData(): Promise<RouterData> {
  const mod = await import('./router-replay.json');
  return mod.default as RouterData;
}
