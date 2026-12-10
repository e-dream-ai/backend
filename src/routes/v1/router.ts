import express, { Request, Response } from "express";
import httpStatus from "http-status";
import { errorMiddleware } from "middlewares/error.middleware";
import authRouter from "routes/v1/auth.routes";
import env from "shared/env";
import { GENERAL_MESSAGES } from "constants/messages/general.constants";
import dreamRouter from "routes/v1/dream.routes";
import feedRouter from "routes/v1/feed.routes";
import playlistRouter from "routes/v1/playlist.routes";
import keyframeRouter from "routes/v1/keyframe.routes";
import modelsRouter from "routes/v1/models.routes";
import stylePresetRouter from "routes/v1/style-preset.routes";
import providerKeyRouter from "routes/v1/provider-key.routes";
import providerKeyInternalRouter from "routes/v1/provider-key-internal.routes";
import featureRouter from "./feature.routes";
import healthRouter from "./health.routes";
import userRouter from "routes/v1/user.routes";
import clientRouter from "routes/v1/client.routes";
import inviteRouter from "routes/v1/invite.routes";
import reportRouter from "routes/v1/report.routes";
import marketingRouter from "routes/v1/marketing.routes";
import simulateAuthFailureRouter from "routes/v1/simulate-auth-failure.routes";
import simulateHelloRouter from "routes/v1/simulate-hello.routes";
import authRouterV2 from "routes/v2/auth.routes";
import webhooksRouterV2 from "routes/v2/webhooks.routes";
import editorProjectRouterV2 from "routes/v2/editor-project.routes";
import { EDITOR_PROJECT_API_PATH } from "constants/editor-project.constants";
import { WEBHOOKS_API_PATH } from "constants/webhook.constants";
import { jsonResponse } from "utils/responses.util";

export const registerRoutes = (app: express.Application) => {
  const version = env.npm_package_version;

  /**
   * @swagger
   * components:
   *   schemas:
   *     Token:
   *       type: object
   *       properties:
   *         AccessToken:
   *           type: string
   *         ExpiresIn:
   *           type: integer
   *           default: 3600
   *         IdToken:
   *           type: string
   *         RefreshToken:
   *           type: string
   *         TokenType:
   *           type: string
   *           default: bearer
   *       xml:
   *         name: customer
   *     ApiResponse:
   *       type: object
   *       properties:
   *         success:
   *           type: boolean
   *           example: true
   *         message:
   *           type: string
   *         data:
   *           type: object
   *     BadApiResponse:
   *       type: object
   *       properties:
   *         success:
   *           type: boolean
   *           example: false
   *         message:
   *           type: string
   *         data:
   *           type: object
   *     StylePreset:
   *       type: object
   *       properties:
   *         uuid:
   *           type: string
   *           format: uuid
   *         name:
   *           type: string
   *         section:
   *           type: string
   *         stylePrompt:
   *           type: string
   *         thumbnail:
   *           type: string
   *           nullable: true
   *         width:
   *           type: integer
   *           nullable: true
   *         height:
   *           type: integer
   *           nullable: true
   *     RecentItem:
   *       type: object
   *       properties:
   *         dreamUuid:
   *           type: string
   *           format: uuid
   *         lastUsedAt:
   *           type: string
   *           format: date-time
   *     EnhanceRunSummary:
   *       type: object
   *       properties:
   *         created:
   *           type: integer
   *         requeued:
   *           type: integer
   *         kept:
   *           type: integer
   *         reused:
   *           type: integer
   *         replaced:
   *           type: integer
   *         cancelled:
   *           type: integer
   *         removed:
   *           type: integer
   *         skipped:
   *           type: integer
   *         hasWork:
   *           type: boolean
   *     EnhanceRunResult:
   *       allOf:
   *         - $ref: '#/components/schemas/EnhanceRunSummary'
   *         - type: object
   *           properties:
   *             linked:
   *               type: integer
   *     Role:
   *       type: object
   *       properties:
   *         id:
   *           type: string
   *         name:
   *           type: string
   *           enum:
   *            - admin
   *            - user
   *            - creator
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *     User:
   *       type: object
   *       properties:
   *         id:
   *           type: string
   *         cognitoId:
   *           type: string
   *         name:
   *           type: string
   *         email:
   *           type: string
   *           format: email
   *         description:
   *           type: string
   *         nsfw:
   *           type: boolean
   *         role:
   *           $ref: '#/components/schemas/Role'
   *         currentDream:
   *           $ref: '#/components/schemas/Dream'
   *         currentPlaylist:
   *           $ref: '#/components/schemas/Playlist'
   *     UserWithToken:
   *       allOf:
   *         - $ref: '#/components/schemas/User'
   *         - type: object
   *           properties:
   *             token:
   *               $ref: '#/components/schemas/Token'
   *     Dream:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         uuid:
   *           type: string
   *         name:
   *           type: string
   *         video:
   *           type: string
   *         original_video:
   *           type: string
   *         thumbnail:
   *           type: string
   *         status:
   *           type: string
   *           enum:
   *            - none
   *            - queue
   *            - processing
   *            - failed
   *            - processed
   *         processedVideoSize:
   *           type: number
   *         processedVideoFrames:
   *           type: number
   *         processedVideoFPS:
   *           type: number
   *         featureRank:
   *           type: number
   *         upvotes:
   *           type: number
   *         downvotes:
   *           type: number
   *         activityLevel:
   *           type: number
   *         nsfw:
   *           type: boolean
   *         frontendUrl:
   *           type: string
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *         user:
   *           $ref: '#/components/schemas/User'
   *         displayedOwner:
   *           $ref: '#/components/schemas/User'
   *     Playlist:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         uuid:
   *           type: string
   *         name:
   *           type: string
   *         description:
   *           type: string
   *           maxLength: 500
   *         thumbnail:
   *           type: string
   *         featureRank:
   *           type: number
   *         loops:
   *           type: integer
   *           minimum: 0
   *         transitionTime:
   *           type: [number, "null"]
   *           minimum: 0
   *           maximum: 60
   *           description: Crossfade seconds between dreams. 0 = hard cut, null = client default.
   *         nsfw:
   *           type: boolean
   *         items:
   *           type: array
   *           $ref: '#/components/schemas/PlaylistItem'
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *         user:
   *           $ref: '#/components/schemas/User'
   *         displayedOwner:
   *           $ref: '#/components/schemas/User'
   *     Keyframe:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         uuid:
   *           type: string
   *         name:
   *           type: string
   *         image:
   *           type: string
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *         user:
   *           $ref: '#/components/schemas/User'
   *     PlaylistItem:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         type:
   *           type: string
   *           enum:
   *            - none
   *            - dream
   *            - playlist
   *         dreamItem:
   *           $ref: '#/components/schemas/Dream'
   *         playlistItem:
   *           $ref: '#/components/schemas/Playlist'
   *         order:
   *           type: number
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *     PlaylistKeyframe:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         keyframe:
   *           $ref: '#/components/schemas/Keyframe'
   *         order:
   *           type: number
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *     FeedItem:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         type:
   *           type: string
   *           enum:
   *            - none
   *            - dream
   *            - playlist
   *         dreamItem:
   *           $ref: '#/components/schemas/Dream'
   *         playlistItem:
   *           $ref: '#/components/schemas/Playlist'
   *         order:
   *           type: number
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *         user:
   *           $ref: '#/components/schemas/User'
   *     Vote:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         type:
   *           type: string
   *           enum:
   *            - none
   *            - upvote
   *            - downvote
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *         user:
   *           $ref: '#/components/schemas/User'
   *     Invite:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         code:
   *           type: string
   *         size:
   *           type: number
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *     ReportType:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         description:
   *           type: string
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *     Report:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         uuid:
   *           type: string
   *         dream:
   *           type: Dream
   *         reportedBy:
   *           type: User
   *         processed:
   *           type: boolean
   *         comments:
   *           type: string
   *         link:
   *           type: string
   *         processedBy:
   *           type: User
   *         reportedAt:
   *           type: string
   *         processedAt:
   *           type: string
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *     Feature:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         name:
   *           type: string
   *         isActive:
   *           type: boolean
   *         created_at:
   *           type: string
   *           format: date
   *         updated_at:
   *           type: string
   *           format: date
   *     Hello:
   *       type: object
   *       properties:
   *         quota:
   *           type: number
   *         quotaExpiresAt:
   *           type: string
   *           format: date-time
   *         currentPlaylistUUID:
   *           type: string
   *         dislikesCount:
   *           type: number
   *     PostHello:
   *       type: object
   *       properties:
   *         quota:
   *           type: number
   *         quotaExpiresAt:
   *           type: string
   *           format: date-time
   *         currentPlaylistUUID:
   *           type: string
   *         nsfw:
   *           type: boolean
   *         dislikesUpdatedAt:
   *           type: string
   *           format: date-time
   *           nullable: true
   *     ClientDream:
   *       type: object
   *       properties:
   *         uuid:
   *           type: string
   *         name:
   *           type: string
   *         artist:
   *           type: string
   *         size:
   *           type: number
   *         status:
   *           type: string
   *           enum:
   *            - none
   *            - queue
   *            - processing
   *            - failed
   *            - processed
   *         fps:
   *           type: number
   *         frames:
   *           type: number
   *         thumbnail:
   *           type: string
   *         upvotes:
   *           type: number
   *         downvotes:
   *           type: number
   *         nsfw:
   *           type: boolean
   *         frontendUrl:
   *           type: string
   *         timestamp:
   *           type: number
   *         video_timestamp:
   *           type: number
   *     ClientPlaylist:
   *       type: object
   *       properties:
   *         id:
   *           type: number
   *         name:
   *           type: string
   *         artist:
   *           type: string
   *         thumbnail:
   *           type: string
   *         nsfw:
   *           type: boolean
   *         loops:
   *           type: integer
   *           minimum: 0
   *         transitionTime:
   *           type: [number, "null"]
   *           minimum: 0
   *           maximum: 60
   *           description: Crossfade seconds between dreams. 0 = hard cut, null = client default.
   *         contents:
   *            type: array
   *            items:
   *              type: object
   *              properties:
   *                uuid:
   *                  type: string
   *                timestamp:
   *                  type: number
   *         timestamp:
   *           type: number
   *     CreatePlaylistRequest:
   *       type: object
   *       required:
   *         - name
   *       properties:
   *         name:
   *           type: string
   *           maxLength: 100
   *         description:
   *           type: string
   *           maxLength: 500
   *         nsfw:
   *           type: boolean
   *         hidden:
   *           type: boolean
   *         loops:
   *           type: integer
   *           minimum: 0
   *         transitionTime:
   *           type: [number, "null"]
   *           minimum: 0
   *           maximum: 60
   *           description: Crossfade seconds between dreams. 0 = hard cut, null = client default.
   *     UpdatePlaylistRequest:
   *       type: object
   *       required:
   *         - name
   *       properties:
   *         name:
   *           type: string
   *           maxLength: 100
   *         description:
   *           type: string
   *           maxLength: 500
   *         featureRank:
   *           type: number
   *         displayedOwner:
   *           type: number
   *         hidden:
   *           type: boolean
   *         loops:
   *           type: integer
   *           minimum: 0
   *         transitionTime:
   *           type: [number, "null"]
   *           minimum: 0
   *           maximum: 60
   *           description: Crossfade seconds between dreams. 0 = hard cut, null = send null to reset to client default.
   *   requestBodies: {}
   *   securitySchemes:
   *     bearerAuth:
   *       type: http
   *       scheme: bearer
   *       bearerFormat: JWT
   *     apiKeyAuth:
   *       type: apiKey
   *       in: header
   *       name: Authorization
   */

  app.get(["/", "/api/v1"], (req: Request, res: Response) => {
    res.status(httpStatus.OK).send({
      message: `e-dream.ai is running api at version ${version}`,
    });
  });

  // health
  app.use("/api/v1/health", healthRouter);

  // register feature router
  app.use("/api/v1/feature", featureRouter);

  // register user router
  app.use("/api/v1/auth", authRouter);

  // register auth router
  app.use("/api/v1/user", userRouter);

  // register dream router
  app.use("/api/v1/client", clientRouter);

  // register dream router
  app.use("/api/v1/dream", dreamRouter);

  // register playlist router
  app.use("/api/v1/playlist", playlistRouter);

  // register keyframe router
  app.use("/api/v1/keyframe", keyframeRouter);

  // register models router
  app.use("/api/v1/models", modelsRouter);

  app.use("/api/v1/style-presets", stylePresetRouter);

  // register provider-key router (user-facing key management)
  app.use("/api/v1/provider-keys", providerKeyRouter);

  // register internal provider-key router (worker-only, x-internal-key guarded)
  app.use("/api/v1/internal/provider-keys", providerKeyInternalRouter);

  // register playlist router
  app.use("/api/v1/feed", feedRouter);

  // register invite router
  app.use("/api/v1/invite", inviteRouter);

  // register report router
  app.use("/api/v1/report", reportRouter);

  // register marketing router
  app.use("/api/v1/marketing", marketingRouter);

  // register simulate auth failure router (internal, protected by x-internal-key header)
  app.use("/api/v1/internal/simulate-auth-failure", simulateAuthFailureRouter);

  // register simulate hello router (internal, protected by x-internal-key header)
  app.use("/api/v1/internal/simulate-hello", simulateHelloRouter);

  // register v2 auth
  app.use("/api/v2/auth", authRouterV2);

  // register v2 webhooks
  app.use(WEBHOOKS_API_PATH, webhooksRouterV2);

  // register v2 editor projects
  app.use(EDITOR_PROJECT_API_PATH, editorProjectRouterV2);

  app.all("/{*splat}", (req, res) => {
    res.status(httpStatus.NOT_FOUND);
    if (req.accepts("json")) {
      res.json(
        jsonResponse({ success: false, message: GENERAL_MESSAGES.NOT_FOUND }),
      );
    } else {
      res.type("txt").send(GENERAL_MESSAGES.NOT_FOUND_404);
    }
  });

  app.use(errorMiddleware);
};
