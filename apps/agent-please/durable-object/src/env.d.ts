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
      THINKING_PROVIDER_ORDER?: string;
      THINKING_AWS_REGION?: string;
      THINKING_AWS_MODEL_ID?: string;
      THINKING_AWS_ROLE_ARN?: string;
      THINKING_AWS_ROLE_SESSION_NAME?: string;
      THINKING_AWS_ACCESS_KEY_ID?: string;
      THINKING_AWS_SECRET_ACCESS_KEY?: string;
      THINKING_VERTEX_LOCATION?: string;
      THINKING_VERTEX_MODEL?: string;
      THINKING_VERTEX_SERVICE_ACCOUNT_JSON?: string;
      THINKING_VERTEX_ACCESS_TOKEN?: string;
      THINKING_AZURE_ENDPOINT?: string;
      THINKING_AZURE_DEPLOYMENT?: string;
      THINKING_AZURE_ACCESS_TOKEN?: string;
      THINKING_AZURE_TENANT_ID?: string;
      THINKING_AZURE_CLIENT_ID?: string;
      THINKING_AZURE_CLIENT_SECRET?: string;
      THINKING_AZURE_SCOPE?: string;
      VISION_PROVIDER_ORDER?: string;
      VISION_AWS_REGION?: string;
      VISION_AWS_MODEL_ID?: string;
      VISION_AWS_ROLE_ARN?: string;
      VISION_AWS_ROLE_SESSION_NAME?: string;
      VISION_AWS_ACCESS_KEY_ID?: string;
      VISION_AWS_SECRET_ACCESS_KEY?: string;
      VISION_VERTEX_LOCATION?: string;
      VISION_VERTEX_MODEL?: string;
      VISION_AZURE_DEPLOYMENT?: string;
      DECISION_PROVIDER_ORDER?: string;
      GEMINI_DECISION_API_KEY?: string;
      DECISION_AZURE_ENDPOINT?: string;
      DECISION_AZURE_API_KEY?: string;
      DECISION_AZURE_ACCESS_TOKEN?: string;
      DECISION_AZURE_DEPLOYMENT?: string;
      DECISION_ALIBABA_ENDPOINT?: string;
      DECISION_ALIBABA_API_KEY?: string;
    }
  }
}

export {};
