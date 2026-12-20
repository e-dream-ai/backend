import express from "express";
import request from "supertest";
import appDataSource from "database/app-data-source";
import { registerMiddlewares } from "middlewares/middleware";
import { registerRoutes } from "routes/v1/router";
import type { Actor } from "./factories";
import { fakeRedis, queueState, r2Send } from "./fakes";
import { assertTestDatabase } from "./test-database";

/**
 * Runs the real routes, middlewares, controllers and SQL against a real
 * Postgres.
 */

let app: express.Application;

export const startTestApi = async (): Promise<void> => {
  assertTestDatabase(appDataSource.options);
  await appDataSource.initialize();

  app = express();
  registerMiddlewares(app);
  registerRoutes(app);
};

export const stopTestApi = async (): Promise<void> => {
  if (appDataSource.isInitialized) await appDataSource.destroy();
};

/** Makes the outside services work again. Database rows stay. */
export const resetFakes = (): void => {
  fakeRedis.entries.clear();
  queueState.failing = false;
  r2Send.mockClear();
};

/** Requests to `/api/v1`, signed in as the actor with a real API key. */
export const as = (actor: Actor) => {
  const agent = request
    .agent(app)
    .set("Authorization", `Api-Key ${actor.apiKey}`);
  const url = (route: string) => `/api/v1${route}`;
  return {
    get: (route: string) => agent.get(url(route)),
    post: (route: string) => agent.post(url(route)),
    put: (route: string) => agent.put(url(route)),
    delete: (route: string) => agent.delete(url(route)),
  };
};

export const asAnonymous = () => request(app);
