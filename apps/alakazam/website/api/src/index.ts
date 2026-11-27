import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_STABILITY_BODY_BYTES, runStability } from './stability';

const app = new Hono();

app.post('/ai/stability/:service', bodyLimit({ maxSize: MAX_STABILITY_BODY_BYTES }), runStability);

export default app;
