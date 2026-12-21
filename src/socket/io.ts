import { Server } from "socket.io";
import { APP_LOGGER } from "shared/logger";

const REMOTE_CONTROL_NAMESPACE = "/remote-control";

let io: Server | null = null;

export const setIo = (server: Server) => {
  io = server;
};

export const getIo = () => {
  return io;
};

export const getUserRoom = (userId: number) => `USER:${userId}`;

export const getSessionRoom = (sessionId: string) => `SESSION:${sessionId}`;

export const disconnectRoom = (room: string): void => {
  try {
    io?.of(REMOTE_CONTROL_NAMESPACE).in(room).disconnectSockets(true);
  } catch (error) {
    APP_LOGGER.error(
      { err: error },
      `Failed to disconnect sockets in room ${room}`,
    );
  }
};
