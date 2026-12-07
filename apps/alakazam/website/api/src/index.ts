import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { MAX_FIND_BODY_BYTES, runFind } from './find';
import { MAX_STABILITY_BODY_BYTES, runStability } from './stability';
import { MAX_UNDERSTAND_BODY_BYTES, runUnderstand } from './understand';

const app = new Hono();

app.post('/ai/stability/:service', bodyLimit({ maxSize: MAX_STABILITY_BODY_BYTES }), runStability);
app.post('/ai/understand', bodyLimit({ maxSize: MAX_UNDERSTAND_BODY_BYTES }), runUnderstand);
app.post('/ai/find', bodyLimit({ maxSize: MAX_FIND_BODY_BYTES }), runFind);

export default app;
