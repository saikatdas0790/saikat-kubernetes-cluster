declare global {
  namespace Cloudflare {
    interface Env {
      CHALLENGE_COOKIE_SECRET: string;
    }
  }
}

export {};
