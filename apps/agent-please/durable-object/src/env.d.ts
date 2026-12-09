declare global {
  namespace Cloudflare {
    interface Env {
      CHALLENGE_COOKIE_SECRET: string;
      LIVE_PROVIDER_ORDER?: string;
      LIVE_RELAY_BASE_URL?: string;
      LIVE_SYSTEM_INSTRUCTIONS?: string;
      VERTEX_PROJECT_ID?: string;
      VERTEX_LOCATION?: string;
      VERTEX_LIVE_MODEL?: string;
      VERTEX_SERVICE_ACCOUNT_JSON?: string;
      VERTEX_ACCESS_TOKEN?: string;
      LIVE_AWS_REGION?: string;
      LIVE_AWS_NOVA_MODEL_ID?: string;
      LIVE_AWS_ROLE_ARN?: string;
      LIVE_AWS_ROLE_SESSION_NAME?: string;
      LIVE_AWS_ACCESS_KEY_ID?: string;
      LIVE_AWS_SECRET_ACCESS_KEY?: string;
      LIVE_AWS_SESSION_TOKEN?: string;
      LIVE_AZURE_ENDPOINT?: string;
      LIVE_AZURE_API_KEY?: string;
      LIVE_AZURE_ACCESS_TOKEN?: string;
      LIVE_AZURE_DEPLOYMENT?: string;
    }
  }
}

export {};
