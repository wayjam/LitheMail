import type { Env } from "./env";

export type AppEnv = {
  Bindings: Env;
  Variables: {
    accountId: number;
    isAdmin: boolean;
    requestId: string;
  };
};
