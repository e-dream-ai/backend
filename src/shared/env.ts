import "dotenv/config";
import {
  bool,
  cleanEnv,
  EnvError,
  json,
  makeValidator,
  num,
  port,
  str,
  url,
} from "envalid";
import Joi from "joi";

const playlistsByModelSchema = Joi.object<Record<string, string>>()
  .pattern(Joi.string(), Joi.string().uuid())
  .required();

const originList = makeValidator<string[]>((input) =>
  input
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean)
    .map((value) => {
      try {
        return new URL(value).origin;
      } catch {
        throw new EnvError(`Invalid origin: ${value}`);
      }
    }),
);

const playlistsByModel = makeValidator<Record<string, string>>((input) => {
  const { error, value } = playlistsByModelSchema.validate(JSON.parse(input));
  if (error) throw new EnvError(error.message);
  return value;
});

export const env = cleanEnv(process.env, {
  npm_package_version: str(),
  NODE_ENV: str(),
  PORT: port(),
  TRUST_PROXY_HOPS: num({ default: 1 }),
  LOGGING: bool(),
  LOGGING_LEVEL: str(),

  /**
   * AWS
   */
  AWS_REGION: str(),
  AWS_ACCESS_KEY_ID: str(),
  AWS_SECRET_ACCESS_KEY: str(),

  /**
   * Cognito
   */
  AWS_COGNITO_USER_POOL_ID: str(),
  AWS_COGNITO_APP_CLIENT_ID: str(),

  /**
   * Cloudflare R2 Storage
   */
  R2_REGION: str(),
  R2_ACCOUNT_ID: str(),
  R2_ACCESS_KEY_ID: str(),
  R2_SECRET_ACCESS_KEY: str(),
  R2_BUCKET_NAME: str(),
  R2_BUCKET_URL: str(),

  /**
   * SES
   */
  AWS_SES_EMAIL_IDENTITY: str(),

  /**
   * SES
   */
  OPS_EMAIL: str(),

  /**
   * Resend
   */
  RESEND_API_KEY: str(),

  /**
   * Marketing
   */
  EMAIL_SECRET: str(),
  MARKETING_UNSUBSCRIBE_SECRET: str(),

  /**
   * REDIS
   */
  // REDISCLOUD_URL is set by heroku automatically
  REDISCLOUD_URL: str(),
  REDIS_HOST: str(),
  REDIS_PORT: port(),
  REDIS_PASSWORD: str(),

  /**
   * Presign Service
   */
  PRESIGN_SERVICE_URL: str(),
  PRESIGN_SERVICE_API_KEY: str(),

  /**
   * Image Worker (CF Worker serving R2 files directly)
   */
  IMAGE_WORKER_URL: str(),
  IMAGE_WORKER_SIGNING_SECRET: str(),

  /**
   * TYPEORM
   */
  TYPEORM_CONNECTION: str(),
  TYPEORM_DATABASE: str(),
  TYPEORM_DRIVER_EXTRA: json(),
  TYPEORM_ENTITIES: str(),
  TYPEORM_HOST: str(),
  TYPEORM_LOGGING: bool(),
  TYPEORM_MIGRATIONS: str(),
  TYPEORM_PASSWORD: str(),
  TYPEORM_PORT: port(),
  TYPEORM_SYNCHRONIZE: bool(),
  TYPEORM_USERNAME: str(),
  TYPEORM_SSL: json(),

  /**
   * FRONTEND
   */
  FRONTEND_URL: url(),
  STUDIO_URL: url({ default: undefined }),
  EXTRA_ALLOWED_ORIGINS: originList({ default: [] }),

  /**
   * API_KEYS
   */
  API_KEYS: json(),

  /**
   * SESSION_SECRET
   */
  SESSION_SECRET: str(),

  /**
   * CIPHER_KEY
   */
  CIPHER_KEY: str(),

  /**
   * SECRET_CIPHER_KEY (AES-256-GCM, 64 hex chars: `openssl rand -hex 32`)
   */
  SECRET_CIPHER_KEY: str(),

  /**
   * WORKOS_CLIENT_ID
   */
  WORKOS_CLIENT_ID: str(),

  /**
   * WORKOS_API_KEY
   */
  WORKOS_API_KEY: str(),

  /**
   * WORKOS_CALLBACK_URL
   */
  WORKOS_CALLBACK_URL: str(),

  /**
   * WORKOS_COOKIE_PASSWORD
   */
  WORKOS_COOKIE_PASSWORD: str(),

  /**
   * WORKOS_AUTH_URL
   */
  WORKOS_AUTH_URL: str(),

  /**
   * WORKOS_AUTH_URL
   */
  WORKOS_ORGANIZATION_ID: str(),

  /**
   * WORKOS_WEBHOOK_SECRET
   */
  WORKOS_WEBHOOK_SECRET: str(),

  /**
   * WORKOS_DEBUG_LOGGING
   */
  WORKOS_DEBUG_LOGGING: bool({ default: false }),

  /**
   * BACKEND_DOMAIN
   */
  BACKEND_DOMAIN: str(),

  /**
   * Google Analytics
   */
  GA_MEASUREMENT_ID: str(),
  GA_API_SECRET: str(),

  /**
   * Designed Playlist UUID
   */
  DESIGNED_PLAYLIST_UUID: str(),

  /**
   * SHEEP Invitation Playlist UUID
   */
  SHEEP_PLAYLIST_UUID: str(),

  STYLE_PRESET_PLAYLISTS: playlistsByModel({ default: {} }),

  /**
   * Internal API key for protected internal endpoints
   */
  INTERNAL_API_KEY: str({ default: "" }),

  /**
   * Routes to log
   */
  LOG_ROUTES: str(),
});

export default env;
