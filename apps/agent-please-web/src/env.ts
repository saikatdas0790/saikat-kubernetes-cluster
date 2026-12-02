import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  AGENT_PLEASE_COUNTER_API_URL: {
    description: 'The workerd counter endpoint used by the server-side UI.',
    schema: (value) => {
      if (value === undefined || value === '') {
        return 'https://durable-objects.agentp.lease/counter';
      }
      const url = new URL(value);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('AGENT_PLEASE_COUNTER_API_URL must be an HTTP or HTTPS URL');
      }
      return value;
    }
  }
});