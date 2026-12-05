import { defineEnvVars } from '@sveltejs/kit/env';

export const variables = defineEnvVars({
  AGENT_PLEASE_AUTH_API_URL: {
    description: 'The Agent Please Durable Object transition API base URL.',
    schema: (value) => {
      if (value === undefined || value === '') {
        return 'http://localhost:8787';
      }
      const url = new URL(value);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new Error('AGENT_PLEASE_AUTH_API_URL must be an HTTP or HTTPS URL');
      }
      return value;
    }
  },
  AGENT_PLEASE_REALTIME_URL: {
    description:
      'The public WebSocket base URL for realtime counter updates.',
    schema: (value) => {
      if (value === undefined || value === '') {
        return 'ws://localhost:8787';
      }
      const url = new URL(value);
      if (url.protocol !== 'wss:' && url.protocol !== 'ws:') {
        throw new Error('AGENT_PLEASE_REALTIME_URL must be a WS or WSS URL');
      }
      return value;
    }
  }
});