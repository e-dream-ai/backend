import * as authController from "controllers/auth.controller";
import { Router } from "express";
import { requireAuth } from "middlewares/require-auth.middleware";

const authRouter = Router();

/**
 * @swagger
 * /api/v1/auth/user:
 *  get:
 *    tags:
 *      - auth
 *    summary: Gets current user
 *    description: Handles current user
 *    responses:
 *      '200':
 *        description: User logged in successfully
 *        content:
 *          application/json:
 *            schema:
 *              type: object
 *              $ref: '#/components/schemas/ApiResponse'
 *              properties:
 *                data:
 *                  type: object
 *                  properties:
 *                    user:
 *                      type: object
 *                      $ref: '#/components/schemas/User'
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
authRouter.get("/user", requireAuth, authController.handleUser);

export default authRouter;
