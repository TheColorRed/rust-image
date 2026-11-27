import { serve } from '@hono/node-server';
import app from './src/index';

/** The Node entry point for testing on your own machine (`npm run dev`). */
const port = Number(process.env.PORT ?? 8787);
serve({ fetch: app.fetch, port }, ({ port }) => console.log(`Alakazam API on http://localhost:${port}`));
