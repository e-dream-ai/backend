import { NextFunction } from "express";
import { Socket } from "socket.io";
import { ExtendedError } from "socket.io/dist/namespace";
import { RequestType, ResponseType } from "types/express.types";
import { getRequestContext } from "utils/api.util";

export const requestContextMiddleware = async (
  req: RequestType,
  res: ResponseType,
  next: NextFunction,
) => {
  try {
    res.locals.requestContext = getRequestContext(req.headers);
    next();
  } catch (error) {
    next(error);
  }
};

export const socketRequestContextMiddleware = async (
  socket: Socket,
  next: (err?: ExtendedError | undefined) => void,
) => {
  try {
    socket.data.requestContext = getRequestContext(socket.handshake.headers);
    next();
  } catch (error) {
    return next(error as ExtendedError);
  }
};
