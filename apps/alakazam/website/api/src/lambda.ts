import { handle } from 'hono/aws-lambda';
import app from './index';

/** The AWS Lambda entry point (production). `template.yaml` points the function at this. */
export const handler = handle(app);
