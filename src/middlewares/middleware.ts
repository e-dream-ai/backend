import express, { NextFunction, Request, Response } from "express";
import bodyParser from "body-parser";
import cors from "cors";
import helmet from "helmet";
import { Namespace } from "socket.io";
import {
  socketAuthMiddleware,
  socketCookieParserMiddleware,
  socketWorkOSAuth,
} from "middlewares/socket.middleware";
import env from "shared/env";
import {
  EDITOR_PROJECT_API_PATH,
  EDITOR_PROJECT_BODY_LIMIT,
} from "constants/editor-project.constants";
import { WEBHOOKS_API_PATH } from "constants/webhook.constants";
import swaggerUi from "swagger-ui-express";
import swaggerJSDoc from "swagger-jsdoc";
import passport from "passport";
import configurePassport from "clients/passport.client";
import cookieParser from "cookie-parser";
import { handleCustomOrigin } from "utils/api.util";
import { ALLOWED_HEADERS, ALLOWED_METHODS } from "constants/api.constants";
import {
  requestContextMiddleware,
  socketRequestContextMiddleware,
} from "./request-context-middleware";
import { requestLogger } from "./request-logger.middleware";
import { httpLogger } from "./http-logger.middleware";
import { requireAuth } from "./require-auth.middleware";

const swaggerPath = "/api/v1/api-docs";

configurePassport();

const options: swaggerJSDoc.Options = {
  definition: {
    openapi: "3.1.0",
    info: {
      title: "edream api 1.0",
      version: "1.0",
      description: "This is the edream api specification.",
    },
    servers: [
      {
        url: `http://localhost:${env.PORT ?? 8080}/`,
      },
      {
        url: "https://e-dream-76c98b08cc5d.herokuapp.com/",
      },
    ],
  },
  apis: [
    "./src/routes/v1/*.routes.ts",
    "./src/routes/v1/router.ts",
    "./src/routes/v2/*.routes.ts",
  ],
};

const swaggerSpec = swaggerJSDoc(options);

const apiSecurityHeaders = helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: {
      defaultSrc: ["'none'"],
      frameAncestors: ["'none'"],
    },
  },
});

const docsContentSecurityPolicy = helmet.contentSecurityPolicy({
  directives: { upgradeInsecureRequests: null },
});

const defaultEmptyBody = (req: Request, _res: Response, next: NextFunction) => {
  req.body ??= {};
  next();
};

export const registerMiddlewares = (app: express.Application) => {
  const version = env.npm_package_version;

  const customHeaders = (req: Request, res: Response, next: NextFunction) => {
    app.disable("x-powered-by");
    res.setHeader("X-Powered-By", `e-dream.ai ${version}`);
    next();
  };

  app.set("trust proxy", env.TRUST_PROXY_HOPS);

  app.use(apiSecurityHeaders);

  // parse cookies
  app.use(cookieParser());

  app.use(WEBHOOKS_API_PATH, bodyParser.raw({ type: "application/json" }));

  // parse json request body
  app.use(
    EDITOR_PROJECT_API_PATH,
    bodyParser.json({ limit: EDITOR_PROJECT_BODY_LIMIT }),
  );
  app.use(bodyParser.json());
  app.use(defaultEmptyBody);

  // cors middleware
  app.use(
    cors({
      // Cors callback function
      origin: handleCustomOrigin,
      credentials: true,
      methods: ALLOWED_METHODS,
      allowedHeaders: ALLOWED_HEADERS,
    }),
  );

  // parse urlencoded request body
  app.use(express.urlencoded({ extended: true }));

  // custom headers
  app.use(customHeaders);

  // pino-http express middleware
  app.use(httpLogger);

  app.use(requestContextMiddleware);

  app.use(requestLogger);

  app.use(passport.initialize());

  // Serve Swagger UI
  app.use(
    swaggerPath,
    requireAuth,
    docsContentSecurityPolicy,
    swaggerUi.serve,
    swaggerUi.setup(swaggerSpec),
  );
};

export const socketRegisterMiddlewares = (namespace: Namespace) => {
  // auth middleware
  namespace.use(socketCookieParserMiddleware);
  namespace.use(socketRequestContextMiddleware);
  namespace.use(socketAuthMiddleware);
  namespace.use(socketWorkOSAuth);
};
