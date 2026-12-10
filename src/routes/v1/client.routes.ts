import { ROLES } from "constants/role.constants";
import * as clientController from "controllers/client.controller";
import { Router } from "express";
import { requireAuth } from "middlewares/require-auth.middleware";
import { checkRoleMiddleware } from "middlewares/role.middleware";
import validatorMiddleware from "middlewares/validator.middleware";
import {
  clientDreamsRequestSchema,
  clientDreamsSchema,
} from "schemas/client.schema";
import { requestDreamSchema } from "schemas/dream.schema";
import { requestPlaylistSchema } from "schemas/playlist.schema";

const clientRouter = Router();

/**
 * @swagger
 * /api/v1/client/hello:
 *  get:
 *    tags:
 *      - client
 *    summary: Gets client hello data
 *    description: Gets client hello data
 *    responses:
 *      '200':
 *        description: Gets client hello data
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      $ref: '#/components/schemas/Hello'
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.get(
  "/hello",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  clientController.handleHello,
);

/**
 * @swagger
 * /api/v1/client/hello:
 *  post:
 *    tags:
 *      - client
 *    summary: Client hello, at launch and hourly
 *    description: Records the client's last ping and version, and returns hello data with the user's NSFW setting and when their dislikes last changed. Replaces GET /client/hello for new clients.
 *    requestBody:
 *      required: false
 *      content:
 *        application/json:
 *          schema:
 *            type: object
 *            properties:
 *              reason:
 *                type: string
 *                enum: [start, refresh]
 *                description: start at launch and sign-in, refresh for the hourly call; missing or unknown counts as start
 *    responses:
 *      '200':
 *        description: Hello data
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      $ref: '#/components/schemas/PostHello'
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.post(
  "/hello",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  clientController.handlePostHello,
);

/**
 * @swagger
 * /api/v1/client/playlist/default:
 *  get:
 *    tags:
 *      - client
 *    summary: Gets client default playlist data
 *    description: Gets client default playlist data
 *    responses:
 *      '200':
 *        description: Gets client default playlist data
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      properties:
 *                        playlist:
 *                           type: array
 *                           items:
 *                             type: object
 *                             properties:
 *                               uuid:
 *                                 type: string
 *                               timestamp:
 *                                 type: number
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.get(
  "/playlist/default",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  clientController.handleGetDefaultPlaylist,
);

/**
 * @swagger
 * /api/v1/client/playlist/{uuid}:
 *  get:
 *    tags:
 *      - client
 *    summary: Gets client playlist data with processed dreams only
 *    description: Gets client playlist data with processed dreams only
 *    parameters:
 *      - name: uuid
 *        in: path
 *        description: playlist uuid
 *        required: true
 *        schema:
 *          type: string
 *    responses:
 *      '200':
 *        description: Gets client playlist data
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      properties:
 *                        playlist:
 *                          type: object
 *                          $ref: '#/components/schemas/ClientPlaylist'
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.get(
  "/playlist/:uuid",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  validatorMiddleware(requestPlaylistSchema),
  clientController.handleGetPlaylist,
);

/**
 * @swagger
 * /api/v1/client/dream/{uuid}/url:
 *  get:
 *    tags:
 *      - client
 *    summary: Gets download dream url
 *    description: Gets download dream url
 *    parameters:
 *      - name: uuid
 *        in: path
 *        description: dream uuid
 *        required: true
 *        schema:
 *          type: string
 *    responses:
 *      '200':
 *        description: Gets download dream url
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      properties:
 *                        url:
 *                          type: string
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.get(
  "/dream/:uuid/url",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  validatorMiddleware(requestDreamSchema),
  clientController.handleGetDownloadUrl,
);

/**
 * @swagger
 * /api/v1/client/dream:
 *  get:
 *    tags:
 *      - client
 *    summary: Gets dreams
 *    description: Gets dreams
 *    parameters:
 *      - name: uuids
 *        in: query
 *        description: uuids separated by comma ","
 *        required: false
 *        schema:
 *          type: string
 *    responses:
 *      '200':
 *        description: Gets dreams
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      properties:
 *                        dreams:
 *                          type: array
 *                          items:
 *                            $ref: '#/components/schemas/ClientDream'
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.get(
  "/dream",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  validatorMiddleware(clientDreamsSchema),
  clientController.handleGetDreams,
);

/**
 * @swagger
 * /api/v1/client/dream:
 *  post:
 *    tags:
 *      - client
 *    summary: Gets dreams
 *    description: Gets dreams
 *    requestBody:
 *      required: true
 *      content:
 *        application/json:
 *          schema:
 *            type: object
 *            properties:
 *              uuids:
 *                type: array
 *                items:
 *                  type: string
 *    responses:
 *      '200':
 *        description: Gets dreams
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      properties:
 *                        dreams:
 *                          type: array
 *                          items:
 *                            $ref: '#/components/schemas/ClientDream'
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.post(
  "/dream",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  validatorMiddleware(clientDreamsRequestSchema),
  clientController.handleDreamsRequest,
);

/**
 * @swagger
 * /api/v1/client/user/dislikes:
 *  get:
 *    tags:
 *      - client
 *    summary: Gets disliked dreams
 *    description: Gets disliked dreams
 *    responses:
 *      '200':
 *        description: Gets disliked dreams
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      properties:
 *                          dislikes:
 *                            type: array
 *                            items: string
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.get(
  "/user/dislikes",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  clientController.handleGetUserDislikes,
);

/**
 * @swagger
 * /api/v1/client/quota:
 *  get:
 *    tags:
 *      - client
 *    summary: Gets user quota
 *    description: Gets user quota
 *    responses:
 *      '200':
 *        description: Gets user quota
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *                      properties:
 *                        quota:
 *                          type: number
 *                        quotaExpiresAt:
 *                          type: string
 *                          format: date-time
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.get(
  "/quota",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  clientController.handleQuota,
);

/**
 * @swagger
 * /api/v1/client/telemetry:
 *  post:
 *    tags:
 *      - client
 *    summary: Receives telemetry
 *    description: Receives telemetry
 *    requestBody:
 *      required: true
 *      content:
 *        application/json:
 *          schema:
 *            type: object
 *            properties:
 *    responses:
 *      '200':
 *        description: Telemetry received
 *        content:
 *          application/json:
 *            schema:
 *              allOf:
 *                - $ref: '#/components/schemas/ApiResponse'
 *                - type: object
 *                  properties:
 *                    data:
 *                      type: object
 *      '400':
 *        description: Bad request
 *        content:
 *          application/json:
 *            schema:
 *              $ref: '#/components/schemas/BadApiResponse'
 *    security:
 *      - bearerAuth: []
 *      - apiKeyAuth: []
 */
clientRouter.post(
  "/telemetry",
  requireAuth,
  checkRoleMiddleware([
    ROLES.USER_GROUP,
    ROLES.CREATOR_GROUP,
    ROLES.ADMIN_GROUP,
  ]),
  clientController.handleTelemetry,
);

export default clientRouter;
