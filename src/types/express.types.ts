import type { CLIENT_MODES } from "constants/api.constants";
import { User } from "entities";
import type { Request, Response } from "express";
import type { DeepPartial } from "utility-types";
import type { User as WorkOSUser } from "@workos-inc/node";

export type RequestType<
  ReqBody = Record<string, unknown>,
  QueryString = Record<string, unknown>,
  Params = Record<string, unknown>,
> = Request<
  DeepPartial<Params>,
  Record<string, unknown>,
  DeepPartial<ReqBody>,
  DeepPartial<QueryString>
>;

// export interface ResponseType extends Response { Locals: LocalsType }

export type ClientMode = (typeof CLIENT_MODES)[number];

export type RequestContext = {
  type?: string;
  version?: string;
  userAgent?: string;
  clientId?: string;
  clientMode?: ClientMode;
};

export type LocalsType = {
  user?: User;
  userRole?: string;
  workosUser?: WorkOSUser;
  accessToken?: string;
  requestContext?: RequestContext;
} & Record<string, unknown>;

export type ResponseType = Response<Record<string, unknown>, LocalsType>;

export type ResponseOptions = {
  message?: string;
};
